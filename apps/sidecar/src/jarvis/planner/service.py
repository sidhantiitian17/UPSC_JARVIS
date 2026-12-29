"""Daily planner v1 and the commitment contract (specs/planner.feature). Rules only: no LLM involved."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from itertools import zip_longest

from jarvis.coverage.service import coverage_nodes
from jarvis.gamification.service import load_days
from jarvis.guards import rest_day as rest_day_guard
from jarvis.planner import catch_up as catch_up_gate
from jarvis.planner import day_clock, last_sixty, mock_calendar
from jarvis.review.cycles import topics_due
from jarvis.review.fsrs_service import stats as review_stats
from jarvis.review.fsrs_service import subject_for_session

MIN_STUDY_BLOCK = 25
MIN_TOPIC_BLOCK = 10  # the exam plan can leave a short tail of a topic for a day
STUDY_KINDS = ("study", "revision")
CLOCK_VALID = timedelta(minutes=15)
CATCH_UP_MINUTES = 15
CATCH_UP_THRESHOLD = 0.7
REVIEW_MIN, REVIEW_MAX_SHARE, REVIEW_CAP = 10, 0.25, 40
RECALL_MINUTES, MAX_RECALLS, RECALL_SHARE = 20, 3, 0.25
STARTERS = [
    "pre.polity",
    "pre.history",
    "pre.economy",
    "pre.geography",
    "pre.environment",
    "pre.science",
    "pre.current",
]
CATCH_UP_NOTE = (
    "Yesterday's plan was only partly verified. A short catch-up recall gate comes first. "
    "No penalty, just a gentle reset."
)
LAST_60_NOTE = "Last 60 days: revision and tests only. You can choose a normal plan for today."


class UnknownSubject(ValueError):
    """The stated weak subject is not in the syllabus."""


class StaleClock(ValueError):
    """The preview's clock times can no longer be kept."""


def theme(subject_id: str) -> str:
    """`pre.polity` and `gs2.polity` are one subject to the owner, so they share one turn in a day."""
    return subject_id.rsplit(".", 1)[-1]


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    if not row:
        return None
    try:
        return json.loads(row["value_json"])
    except (TypeError, ValueError):
        return None  # an unreadable saved value proves nothing; never crash the planner on it


def _minutes_setting(conn: sqlite3.Connection, key: str, default: int, low: int, high: int) -> int:
    """A saved minute preference, clamped to the range Settings accepts (focus also to a useful block)."""
    value = _setting(conn, key)
    if type(value) is not int:
        return default
    return min(high, max(low, value))


def _local(now: datetime | None) -> datetime:
    return (now or datetime.now(UTC)).astimezone()


def _subject_titles(conn: sqlite3.Connection) -> dict[str, str]:
    return {
        r["id"]: r["title"]
        for r in conn.execute("select id, title from syllabus_node where kind = 'subject'")
    }


def weak_subjects(conn: sqlite3.Connection) -> list[tuple[str, int]]:
    """[(subject_id, recall %)] lowest recall first, from every answered gate question."""
    total: dict[str, int] = defaultdict(int)
    right: dict[str, int] = defaultdict(int)
    for r in conn.execute(
        "select session_id, count(*) as n, sum(correct) as ok from attempt group by session_id"
    ):
        if r["session_id"] is None:
            continue
        subject = subject_for_session(conn, r["session_id"])
        if subject == "unknown":  # an untagged session is evidence about no subject
            continue
        total[subject] += r["n"]
        right[subject] += r["ok"]
    ranked = sorted(
        ((s, round(100 * right[s] / total[s])) for s in total if total[s] > 0), key=lambda x: (x[1], x[0])
    )
    return ranked


def _starters(conn: sqlite3.Connection, titles: dict[str, str]) -> list[str]:
    present = [s for s in STARTERS if s in titles]
    return present or list(titles)[:3]


def _untouched(conn: sqlite3.Connection, titles: dict[str, str], seen: set[str]) -> list[str]:
    """Subjects with no recall history: Prelims starters first, then any other subject."""
    return [s for s in STARTERS if s in titles and s not in seen] or [s for s in titles if s not in seen]


def _valid_block(block: object) -> bool:
    if not isinstance(block, dict):
        return False
    if not isinstance(block.get("kind"), str) or not isinstance(block.get("reason"), str):
        return False
    if type(block.get("minutes")) is not int or block["minutes"] <= 0:
        return False
    return all(
        block.get(field) is None or isinstance(block.get(field), str)
        for field in ("subject_id", "subject", "starts", "ends", "node_id", "topic")
    )


def _valid_commitment(committed: object) -> dict | None:
    """Normalize a saved daily plan, or None when it cannot prove a commitment.

    Older records may lack ``free_minutes``; it then falls back to the study minutes.
    Anything else malformed is ignored rather than crashing status/plan responses.
    """
    if not isinstance(committed, dict):
        return None
    study = committed.get("study_minutes")
    blocks = committed.get("blocks", [])
    if type(study) is not int or study < 0 or not isinstance(blocks, list):
        return None
    if not all(_valid_block(block) for block in blocks):
        return None
    free = committed.get("free_minutes")
    return {
        "free_minutes": free if type(free) is int and free >= 0 else study,
        "study_minutes": study,
        "blocks": [
            {
                "kind": block["kind"],
                "subject_id": block.get("subject_id"),
                "subject": block.get("subject"),
                "minutes": block["minutes"],
                "reason": block["reason"],
                **{
                    field: block[field]
                    for field in ("starts", "ends", "node_id", "topic")
                    if block.get(field) is not None
                },
            }
            for block in blocks
        ],
    }


def day_commitment(conn: sqlite3.Connection, day: date) -> dict | None:
    """That day's commitment: the committed daily plan, else a confirmed topic-calendar day."""
    committed = _valid_commitment(_setting(conn, f"plan:{day.isoformat()}"))
    if committed is not None:
        return committed
    from jarvis.planner import topic_day

    try:
        saved = topic_day._schedule(conn).plans.get(day.isoformat())
    except topic_day.Conflict:
        return None  # an unreadable schedule never proves a commitment
    if saved is None:
        return None
    draft = saved.draft
    blocks = []
    if draft.review_minutes:
        blocks.append(_block("review", draft.review_minutes, "confirmed in the topic calendar"))
    blocks += [
        _block(
            "study",
            topic.minutes,
            "confirmed in the topic calendar",
            subject_id=topic.subject_id,
            subject=topic.subject_title,
            node_id=topic.node_id,
            topic=topic.title,
        )
        for topic in draft.topics
    ]
    return {
        "source": "topic_calendar",
        "free_minutes": draft.available_minutes,
        "study_minutes": draft.study_minutes,
        "blocks": blocks,
    }


def yesterday_status(conn: sqlite3.Connection, now: datetime | None) -> dict | None:
    y = _local(now).date() - timedelta(days=1)
    committed = day_commitment(conn, y)
    if not committed or not committed.get("study_minutes"):
        return None
    days = load_days(conn)
    verified = round(days[y].minutes) if y in days else 0
    mins = int(committed["study_minutes"])
    return {
        "committed_minutes": mins,
        "verified_minutes": verified,
        # M13.7: an acknowledged rest day is never missed, so it adds no catch-up.
        "missed": verified < CATCH_UP_THRESHOLD * mins and not rest_day_guard.is_acknowledged(conn, y),
    }


def _missed(yday: dict | None) -> bool:
    return bool(yday and yday["missed"])


def _block(kind: str, minutes: int, reason: str, **extra: str | None) -> dict:
    return {"kind": kind, "subject_id": None, "subject": None, "minutes": minutes, "reason": reason, **extra}


def build_plan(
    conn: sqlite3.Connection,
    free_hours: float,
    now: datetime | None = None,
    *,
    exam: date | None = None,
    clock_from: datetime | None = None,
    weak_subject: str | None = None,
) -> dict:
    """`weak_subject` is one the owner names for this plan: it comes first and gets the most blocks."""
    return _build_plan_minutes(
        conn, int(free_hours * 60), now, exam=exam, clock_from=clock_from, weak_subject=weak_subject
    )


def _subject_picks(
    conn: sqlite3.Connection,
    titles: dict[str, str],
    today: date,
    *,
    revising: bool,
    blocks: int,
    stated: str | None = None,
) -> list[tuple[str, str]]:
    """[(subject_id, reason)] in the order study time is handed out, one subject per theme.

    A longer day reaches more subjects, so that none takes more than about a third of it.
    """
    weak = weak_subjects(conn)
    prefix = "revise your weakest area" if revising else "weakest area"
    known = [
        (s, f"{prefix}: {p}% recall" if i < 3 else f"{p}% recall so far") for i, (s, p) in enumerate(weak)
    ]
    tested = {theme(s) for s, _ in weak}
    starters = _starters(conn, titles)
    if revising:
        order = known + [(s, "revise what you have already read") for s in starters][:3]
    elif len({theme(s) for s, _ in known}) >= 3:
        fresh = [s for s in _untouched(conn, titles, {s for s, _ in weak}) if theme(s) not in tested]
        # Rotates by date, and starts second so that even a two-block day reaches it.
        turn = today.toordinal() % len(fresh) if fresh else 0
        new = [(s, "not studied yet") for s in fresh[turn:] + fresh[:turn]]
        order = [pick for pair in zip_longest(known, new) for pick in pair if pick is not None]
    else:
        order = known + [(s, "starter subject for Prelims") for s in starters]
    if stated:
        order.insert(0, (stated, "you said this is a weak subject"))
    picks: dict[str, tuple[str, str]] = {}
    for pick in order:
        if len(picks) >= max(3, (blocks + 1) // 2):
            break
        picks.setdefault(theme(pick[0]), pick)
    result = list(picks.values())
    if stated and len(result) > 2:
        # Twice in each round: first, and again half way.
        result.insert(len(result) // 2 + 1, result[0])
    return result


def _todays_intention(conn: sqlite3.Connection, now: datetime | None, titles: dict[str, str]) -> str | None:
    from jarvis.planner import intention

    try:
        saved = intention.snapshot(conn, now or datetime.now(UTC)).today
    except intention.IntentionConflict:
        return None
    return saved.subject_id if saved and saved.subject_id in titles else None


def _exam_plan_topics(conn: sqlite3.Connection, today: date) -> tuple[list, list[str]]:
    from jarvis.planner import backward_plan, long_range

    try:
        saved = backward_plan.load(conn)
    except long_range.Conflict:
        return [], ["Your saved backward plan could not be read, so it was not used."]
    if saved is None:
        return [], []
    share = backward_plan.share(conn, saved, today)
    changed = (
        "Some topics in your saved backward plan changed in the syllabus. Revise the plan to include them."
    )
    return share.topics, [changed] if share.changed else []


def _week_plan_topics(conn: sqlite3.Connection, today: date, revising: bool, skip: set[str]) -> list:
    from jarvis.insights import week_plan

    return week_plan.for_day(conn, today, revising=revising, skip=skip)


def recall_room(free: int) -> int:
    """How many topic recalls fit a day: a quarter of the free time, and one even on a short day."""
    return min(MAX_RECALLS, max(1, int(RECALL_SHARE * free) // RECALL_MINUTES)) if free >= 60 else 0


def _recall_blocks(conn: sqlite3.Connection, free: int, now: datetime | None) -> list[tuple[str, dict]]:
    """[(reason, block fields)] for the topic recalls that are due, the oldest first."""
    room = recall_room(free)
    out = []
    for topic in topics_due(conn, _local(now))[:room] if room else []:
        late = topic["days_overdue"]
        since = "due today" if not late else f"due for {late} day{'' if late == 1 else 's'}"
        fields = {"subject_id": topic["subject_id"], "subject": topic["subject"]}
        out.append(
            (
                f"{topic['next_recall']} recall, {since}",
                {**fields, "node_id": topic["node_id"], "topic": topic["title"]},
            )
        )
    return out


def _build_plan_minutes(
    conn: sqlite3.Connection,
    free: int,
    now: datetime | None,
    *,
    exam: date | None = None,
    clock_from: datetime | None = None,
    weak_subject: str | None = None,
) -> dict:
    # Settings allows a 5-minute timer focus; a planned study block must still be useful.
    focus = _minutes_setting(conn, "focus_minutes", 50, MIN_STUDY_BLOCK, 180)
    rest = _minutes_setting(conn, "break_minutes", 10, 1, 60)
    titles = _subject_titles(conn)
    if weak_subject is not None and weak_subject not in titles:
        raise UnknownSubject("Choose a subject from your syllabus.")
    today = _local(now).date()
    revising = last_sixty.snapshot(conn, last_sixty.ist_today(now), exam).active
    clock, layout_notes = day_clock.for_day(conn, free, _local(clock_from or now))
    blocks: list[dict] = []
    notes: list[str] = []

    def place(kind: str, minutes: int, reason: str, **extra: str | None) -> None:
        blocks.append(_block(kind, minutes, reason, **extra, **clock.take(minutes)))

    def rest_if_more() -> None:
        if clock.room - rest >= MIN_STUDY_BLOCK:
            place("break", rest, "rest")

    resting_today = rest_day_guard.is_acknowledged(conn, today)
    if resting_today:
        notes.append(
            "Today is your acknowledged rest day. No catch-up work is added; "
            "rest is part of the plan."
        )
    catch_up = (
        not resting_today
        and _missed(yesterday_status(conn, now))
        and not catch_up_gate.is_done(conn, today)
        and free >= 3 * MIN_STUDY_BLOCK
        and clock.seek(CATCH_UP_MINUTES)
    )
    if catch_up:
        place("catch_up", CATCH_UP_MINUTES, "catch-up recall gate for yesterday's plan")
        notes.append(CATCH_UP_NOTE)

    stats = review_stats(conn, (now or datetime.now(UTC)).astimezone(UTC))
    due = min(stats["due_now"], stats["remaining_today"])
    cap = min(REVIEW_CAP, int(REVIEW_MAX_SHARE * free))
    if due > 0 and cap >= REVIEW_MIN and clock.seek(REVIEW_MIN):
        place("review", min(clock.room, max(REVIEW_MIN, min(due, cap))), f"{due} cards due")

    for reason, topic_fields in _recall_blocks(conn, free, now):
        if clock.seek(RECALL_MINUTES):
            place("revision", RECALL_MINUTES, reason, **topic_fields)

    if revising:
        notes.append(LAST_60_NOTE)
        if _mock_today(conn, today):
            notes.append("A mock is booked today, so no extra test is added.")
        else:
            length = 120 if free >= 240 else 60 if free >= 120 else 0
            if length and (clock.seek(length) or (length := 60) and clock.seek(length)):
                place("test", length, "timed practice test on what you have revised")
                rest_if_more()

    kind = "revision" if revising else "study"

    def place_study(minutes: int, reason: str, least: int = MIN_STUDY_BLOCK, **extra: str | None) -> int:
        """One block at the next stretch with room for `least`; returns the minutes placed."""
        while clock.room < least:
            if not clock.next_span():
                return 0
        minutes = min(minutes, clock.room)
        place(kind, minutes, reason, **extra)
        rest_if_more()
        return minutes

    room = (free - sum(b["minutes"] for b in blocks) + rest) // (focus + rest)
    picks = _subject_picks(conn, titles, today, revising=revising, blocks=room, stated=weak_subject)
    first = _todays_intention(conn, now, titles)
    if first:
        place_study(focus, "your intention from last evening", subject_id=first, subject=titles[first])
    topics = []
    if not revising:
        topics, plan_notes = _exam_plan_topics(conn, today)
        notes += plan_notes
        for topic in topics:
            left = max(MIN_TOPIC_BLOCK, topic.minutes)
            while left > 0:
                # A tail too short to be useful joins the block before it.
                chunk = left if left < focus + MIN_STUDY_BLOCK else focus
                placed = place_study(
                    chunk,
                    "from your exam plan",
                    min(chunk, MIN_STUDY_BLOCK),
                    subject_id=topic.subject_id,
                    subject=topic.subject,
                    node_id=topic.node_id,
                    topic=topic.title,
                )
                if not placed:
                    break
                left -= placed
                if 0 < left < MIN_TOPIC_BLOCK:
                    break
    for item in _week_plan_topics(conn, today, revising, {t.node_id for t in topics}):
        left = item.minutes
        while left >= MIN_STUDY_BLOCK:
            placed = place_study(
                left if left < focus + MIN_STUDY_BLOCK else focus,
                "from your weekly plan",
                subject_id=item.subject_id,
                subject=item.subject,
                node_id=item.node_id,
                topic=item.title if item.title != item.subject else None,
            )
            if not placed:
                break
            left -= placed
    i = 1 if first and len(picks) > 1 and theme(picks[0][0]) == theme(first) else 0
    while picks:
        sid, reason = picks[i % len(picks)]
        if not place_study(focus, reason, subject_id=sid, subject=titles.get(sid, sid)):
            break
        i += 1
    if blocks and blocks[-1]["kind"] == "break":
        blocks.pop()
    return {
        "free_minutes": free,
        "planned_minutes": sum(b["minutes"] for b in blocks),
        "blocks": blocks,
        "catch_up": catch_up,
        "notes": notes + layout_notes,
        "mode": "last_60" if revising else "normal",
    }


def _mock_today(conn: sqlite3.Connection, today: date) -> bool:
    try:
        return bool(day_clock.mock_spans(conn, today))
    except mock_calendar.Conflict:
        return False


def preview_plan(
    conn: sqlite3.Connection,
    free_hours: float,
    now: datetime,
    clock_from: datetime | None = None,
    weak_subject: str | None = None,
) -> dict:
    """Bind the visible plan to its local date and the inputs/evidence used to build it."""
    day = _local(now).date().isoformat()
    laid_out = now
    if clock_from is not None and day_clock.load(conn).windows:
        if (
            not timedelta(0) <= now - clock_from <= CLOCK_VALID
            or _local(clock_from).date().isoformat() != day
        ):
            raise StaleClock("These clock times are out of date. Preview the plan again.")
        laid_out = clock_from
    plan = build_plan(conn, free_hours, now, clock_from=laid_out, weak_subject=weak_subject)
    payload = {
        "date": day,
        "free_hours": free_hours,
        "weak_subject": weak_subject,
        "plan": plan,
        "review": review_stats(conn, now.astimezone(UTC)),
        "weak_subjects": weak_subjects(conn),
        "yesterday": yesterday_status(conn, now),
        "current_commitment": _setting(conn, f"plan:{day}"),
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return {
        **plan,
        "preview_date": day,
        "preview_digest": digest,
        "clock_from": _local(laid_out).isoformat(),
    }


def commit_plan(conn: sqlite3.Connection, plan: dict, now: datetime | None = None) -> dict:
    day = _local(now).date().isoformat()
    record = {
        "free_minutes": plan["free_minutes"],
        "study_minutes": sum(b["minutes"] for b in plan["blocks"] if b["kind"] in STUDY_KINDS),
        "blocks": plan["blocks"],
    }
    existing = _setting(conn, f"plan:{day}")
    if existing == record:
        return existing
    from jarvis.planner.start_delay import invalidate

    invalidate(conn, day)
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json = excluded.value_json",
        (f"plan:{day}", json.dumps(record)),
    )
    return record


def planner_status(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    today = _local(now).date()
    yday = yesterday_status(conn, now)
    gate = catch_up_gate.snapshot(conn, _local(now), missed=_missed(yday))
    return {
        "committed_today": day_commitment(conn, today),
        "yesterday": yday,
        "catch_up_due": _missed(yday) and not catch_up_gate.is_done(conn, today),
        "catch_up": gate,
        "last_60": last_sixty.snapshot(conn, last_sixty.ist_today(now)),
        "subjects": [{"id": s, "title": title} for s, title in _subject_titles(conn).items()],
    }


def build_horizon(
    conn: sqlite3.Connection,
    exam_date: date,
    weekdays: list[int],
    free_hours: float,
    now: datetime | None = None,
) -> dict:
    """Read-only capacity and current evidence, never a completion forecast."""
    at = _local(now)
    today = at.date()
    days = (exam_date - today).days
    available = set(weekdays)
    if not 1 <= days <= 730:
        raise ValueError("Enter an exam date 1 to 730 days in the future.")
    if (
        not available
        or len(available) != len(weekdays)
        or any(type(day) is not int or not 1 <= day <= 7 for day in weekdays)
    ):
        raise ValueError("Select distinct available weekdays (Monday to Sunday).")
    if not 1 <= free_hours <= 16:
        raise ValueError("Available hours must be between 1 and 16.")
    last_60 = exam_date - timedelta(days=60)
    earlier = final = 0
    for offset in range(days):
        day = today + timedelta(days=offset)
        if day.isoweekday() in available:
            if day < last_60:
                earlier += 1
            else:
                final += 1
    review = review_stats(conn, at.astimezone(UTC))
    return {
        "as_of": today.isoformat(),
        "exam_date": exam_date.isoformat(),
        "calendar_days": days,
        "last_60_starts": last_60.isoformat(),
        "in_last_60": today >= last_60,
        "earlier_available_days": earlier,
        "final_60_available_days": final,
        "capacity_minutes": (earlier + final) * int(free_hours * 60),
        "due_cards": review["due_now"],
        "review_remaining_today": review["remaining_today"],
        "coverage": [n for n in coverage_nodes(conn) if n["kind"] == "subject"],
        "today_preview": build_plan(conn, free_hours, at, exam=exam_date)
        if today.isoweekday() in available
        else None,
    }


def recovery_preview(conn: sqlite3.Connection, remaining_minutes: int, now: datetime) -> dict:
    """One read-only comparison, not a commitment or proof of recovery."""
    if type(remaining_minutes) is not int or not 0 <= remaining_minutes <= 960:
        raise ValueError("Choose 0 to 960 remaining minutes.")
    yesterday = (_local(now) - timedelta(days=1)).date()
    commitment = day_commitment(conn, yesterday)
    committed = commitment.get("study_minutes") if commitment else None
    days = load_days(conn)
    verified = round(days[yesterday].minutes) if yesterday in days else 0
    deficit = max(0, committed - verified) if type(committed) is int and committed >= 0 else None
    if deficit is None:
        committed = None
    ordinary = _build_plan_minutes(conn, remaining_minutes, now)
    recovery = None
    allocated = 0
    if deficit is not None and deficit >= MIN_STUDY_BLOCK:
        blocks = ordinary["blocks"].copy()
        study = next((i for i in range(len(blocks) - 1, -1, -1) if blocks[i]["kind"] in STUDY_KINDS), None)
        timed = bool(day_clock.load(conn).windows)
        available = (
            blocks[study]["minutes"]
            if study is not None
            else 0
            if timed  # no window has room, so there is no clock time to offer
            else min(
                _minutes_setting(conn, "focus_minutes", 50, MIN_STUDY_BLOCK, 180),
                remaining_minutes - ordinary["planned_minutes"],
            )
        )
        minutes = min(deficit, available)
        if minutes >= MIN_STUDY_BLOCK:
            general = {
                "kind": "recovery",
                "subject_id": None,
                "subject": None,
                "minutes": minutes,
                "reason": "Optional general re-study; choose the material yourself.",
            }
            if study is None:
                blocks.append(general)
            else:
                if starts := blocks[study].get("starts"):
                    general |= {"starts": starts, "ends": day_clock.later(starts, minutes)}
                blocks[study] = general
            allocated = minutes
            recovery = {
                **ordinary,
                "planned_minutes": sum(block["minutes"] for block in blocks),
                "blocks": blocks,
                "notes": [*ordinary["notes"], "Preview only: recovery time is allocated, not yet verified."],
            }
    return {
        "yesterday_date": yesterday.isoformat(),
        "committed_minutes": committed,
        "verified_minutes": verified,
        "deficit_minutes": deficit,
        "allocated_recovery_minutes": allocated,
        "unallocated_deficit_minutes": deficit - allocated if deficit is not None else None,
        "ordinary": ordinary,
        "recovery": recovery,
    }
