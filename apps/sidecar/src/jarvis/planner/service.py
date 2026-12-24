"""Daily planner v1 and the commitment contract (specs/planner.feature). Rules only: no LLM involved."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from jarvis.coverage.service import coverage_nodes
from jarvis.gamification.service import load_days
from jarvis.review.fsrs_service import stats as review_stats
from jarvis.review.fsrs_service import subject_for_session

MIN_STUDY_BLOCK = 25
CATCH_UP_MINUTES = 15
CATCH_UP_THRESHOLD = 0.7
REVIEW_MIN, REVIEW_MAX_SHARE, REVIEW_CAP = 10, 0.25, 40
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


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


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


def yesterday_status(conn: sqlite3.Connection, now: datetime | None) -> dict | None:
    at = _local(now)
    y = (at - timedelta(days=1)).date()
    committed = _setting(conn, f"plan:{y.isoformat()}")
    if not committed or not committed.get("study_minutes"):
        return None
    verified = round(load_days(conn).get(y).minutes) if y in load_days(conn) else 0
    mins = int(committed["study_minutes"])
    return {
        "committed_minutes": mins,
        "verified_minutes": verified,
        "missed": verified < CATCH_UP_THRESHOLD * mins,
    }


def build_plan(conn: sqlite3.Connection, free_hours: float, now: datetime | None = None) -> dict:
    return _build_plan_minutes(conn, int(free_hours * 60), now)


def _build_plan_minutes(conn: sqlite3.Connection, free: int, now: datetime | None) -> dict:
    focus = int(_setting(conn, "focus_minutes") or 50)
    rest = int(_setting(conn, "break_minutes") or 10)
    titles = _subject_titles(conn)
    blocks: list[dict] = []
    notes: list[str] = []
    used = 0

    yday = yesterday_status(conn, now)
    catch_up = bool(yday and yday["missed"]) and free >= 3 * MIN_STUDY_BLOCK
    if catch_up:
        blocks.append(
            {"kind": "catch_up", "subject_id": None, "subject": None, "minutes": CATCH_UP_MINUTES,
             "reason": "catch-up recall gate for yesterday's plan"}
        )  # fmt: skip
        used += CATCH_UP_MINUTES
        notes.append(CATCH_UP_NOTE)

    stats = review_stats(conn, (now or datetime.now(UTC)).astimezone(UTC))
    due = min(stats["due_now"], stats["remaining_today"])
    cap = min(REVIEW_CAP, int(REVIEW_MAX_SHARE * free))
    if due > 0 and cap >= REVIEW_MIN:
        minutes = max(REVIEW_MIN, min(due, cap))
        blocks.append(
            {"kind": "review", "subject_id": None, "subject": None, "minutes": minutes,
             "reason": f"{due} cards due"}
        )  # fmt: skip
        used += minutes

    weak = weak_subjects(conn)
    picks: list[tuple[str, str]] = [(s, f"weakest area: {pct}% recall") for s, pct in weak[:3]]
    if len(picks) >= 3:
        fresh = _untouched(conn, titles, {s for s, _ in weak})
        if fresh:
            # Rotates by date, and sits second so that even a two-block day reaches it.
            sid = fresh[_local(now).date().toordinal() % len(fresh)]
            picks = [picks[0], (sid, "not studied yet"), picks[1]]
    for s in _starters(conn, titles):
        if len(picks) >= 3:
            break
        if all(s != p[0] for p in picks):
            picks.append((s, "starter subject for Prelims"))

    i = 0
    remaining = free - used
    while remaining >= MIN_STUDY_BLOCK and picks:
        minutes = min(focus, remaining)
        sid, reason = picks[i % len(picks)]
        blocks.append(
            {
                "kind": "study",
                "subject_id": sid,
                "subject": titles.get(sid, sid),
                "minutes": minutes,
                "reason": reason,
            }
        )
        i += 1
        remaining -= minutes
        if remaining - rest >= MIN_STUDY_BLOCK:
            blocks.append(
                {"kind": "break", "subject_id": None, "subject": None, "minutes": rest, "reason": "rest"}
            )
            remaining -= rest
    planned = sum(b["minutes"] for b in blocks)
    return {
        "free_minutes": free,
        "planned_minutes": planned,
        "blocks": blocks,
        "catch_up": catch_up,
        "notes": notes,
    }


def preview_plan(conn: sqlite3.Connection, free_hours: float, now: datetime) -> dict:
    """Bind the visible plan to its local date and the inputs/evidence used to build it."""
    day = _local(now).date().isoformat()
    plan = build_plan(conn, free_hours, now)
    payload = {
        "date": day,
        "free_hours": free_hours,
        "plan": plan,
        "review": review_stats(conn, now.astimezone(UTC)),
        "weak_subjects": weak_subjects(conn),
        "yesterday": yesterday_status(conn, now),
        "current_commitment": _setting(conn, f"plan:{day}"),
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return {**plan, "preview_date": day, "preview_digest": digest}


def commit_plan(conn: sqlite3.Connection, plan: dict, now: datetime | None = None) -> dict:
    day = _local(now).date().isoformat()
    record = {
        "free_minutes": plan["free_minutes"],
        "study_minutes": sum(b["minutes"] for b in plan["blocks"] if b["kind"] == "study"),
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
    day = _local(now).date().isoformat()
    yday = yesterday_status(conn, now)
    return {
        "committed_today": _setting(conn, f"plan:{day}"),
        "yesterday": yday,
        "catch_up_due": bool(yday and yday["missed"]),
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
        "today_preview": build_plan(conn, free_hours, at) if today.isoweekday() in available else None,
    }


def recovery_preview(conn: sqlite3.Connection, remaining_minutes: int, now: datetime) -> dict:
    """One read-only comparison, not a commitment or proof of recovery."""
    if type(remaining_minutes) is not int or not 0 <= remaining_minutes <= 960:
        raise ValueError("Choose 0 to 960 remaining minutes.")
    yesterday = (_local(now) - timedelta(days=1)).date()
    commitment = _setting(conn, f"plan:{yesterday.isoformat()}")
    committed = commitment.get("study_minutes") if isinstance(commitment, dict) else None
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
        study = next((i for i in range(len(blocks) - 1, -1, -1) if blocks[i]["kind"] == "study"), None)
        available = (
            blocks[study]["minutes"]
            if study is not None
            else min(
                int(_setting(conn, "focus_minutes") or 50), remaining_minutes - ordinary["planned_minutes"]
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
