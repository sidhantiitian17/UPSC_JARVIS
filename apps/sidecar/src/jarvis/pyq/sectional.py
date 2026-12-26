"""One local timed sectional mini-mock; exact current PYQ evidence governs the whole score."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.pyq.explore import selection
from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision
from jarvis.pyq.service import PyqError, get_question, reported
from jarvis.pyq.service import _row as question_from_row

_SECONDS_PER_ITEM = 72
_SIZES = (5, 10, 20)
_RUBRICS = ("negative_third", "no_penalty")


class SectionalConflict(PyqError):
    """The requested edit no longer applies to this timed mini-mock."""


def _eligible(q: dict) -> bool:
    options = q["options"]
    return bool(
        owner_answer(q)
        and q["stem"].strip()
        and isinstance(options, list)
        and len(options) == len(CHOICES)
        and all(isinstance(o, str) and o.strip() for o in options)
        and len({o.strip().casefold() for o in options}) == len(CHOICES)
    )


def _read_question(conn: sqlite3.Connection, qid: str) -> dict | None:
    try:
        return None if reported(conn, qid) else get_question(conn, qid)
    except (KeyError, json.JSONDecodeError):
        return None


def available_topics(conn: sqlite3.Connection) -> list[dict]:
    eligible: dict[str, bool] = {}
    counts: Counter[str] = Counter()
    titles = {}
    for row in conn.execute(
        "select t.pyq_id, n.id, n.title from pyq_tag t join pyq p on p.id=t.pyq_id "
        "join syllabus_node n on n.id=t.node_id "
        "where t.status='accepted' and p.phase='prelims' and p.paper='gs-paper-1' "
        "and p.status='verified' and p.answer_source='owner-verified' and p.answer is not null"
    ):
        qid, topic = row["pyq_id"], row["id"]
        if qid not in eligible:
            q = _read_question(conn, qid)
            eligible[qid] = q is not None and _eligible(q)
        if eligible[qid]:
            counts[topic] += 1
            titles[topic] = row["title"]
    return [
        {"topic_id": topic, "title": titles[topic], "eligible": counts[topic]}
        for topic in sorted(counts, key=lambda t: (titles[t].casefold(), t))
    ]


def _choice(event: dict | str | None) -> str | None:
    value = event.get("choice") if isinstance(event, dict) else event
    return value if value in CHOICES else None


def _missing_timing(row: sqlite3.Row, choices: dict, at: datetime) -> list[int]:
    started = datetime.fromisoformat(row["started_at"])
    expires = datetime.fromisoformat(row["expires_at"])
    clock_error = (
        "The clock moved backwards. Your saved choices are unchanged; correct the clock and try again."
    )
    if at < started:
        raise SectionalConflict(clock_error)
    missing = []
    for position, event in choices.items():
        try:
            saved = datetime.fromisoformat(event["saved_at"])
            selected = event["choice"]
            within_window = started <= saved < expires and (selected is None or selected in CHOICES)
        except (KeyError, TypeError, ValueError):
            within_window = False
        if not within_window:
            missing.append(int(position))
        elif at < saved:
            raise SectionalConflict(clock_error)
    return sorted(missing)


def _view(row: sqlite3.Row) -> dict:
    choices = json.loads(row["choices_json"])
    items = [
        {k: v for k, v in slot.items() if k != "revision"}
        | {"choice": _choice(choices.get(str(slot["position"])))}
        for slot in json.loads(row["items_json"])
    ]
    receipt = json.loads(row["receipt_json"]) if row["receipt_json"] else {}
    return {
        "run_id": row["id"],
        "topic_id": row["topic_id"],
        "topic_title": row["topic_title"],
        "size": row["item_count"],
        "rubric": row["rubric"],
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "finished_at": row["finished_at"],
        "status": receipt.get("status", "active"),
        "invalidated_items": receipt.get("invalidated_items", []),
        "invalidated_reason": receipt.get("invalidated_reason"),
        "result": receipt.get("result"),
        "items": items,
    }


def _row(conn: sqlite3.Connection, rid: str) -> sqlite3.Row:
    row = conn.execute("select * from pyq_sectional where id=?", (rid,)).fetchone()
    if row is None:
        raise KeyError(rid)
    return row


def active(conn: sqlite3.Connection) -> dict | None:
    row = conn.execute("select * from pyq_sectional where finished_at is null").fetchone()
    return _view(row) if row is not None else None


def latest(conn: sqlite3.Connection) -> dict | None:
    row = conn.execute(
        "select * from pyq_sectional where finished_at is not null order by finished_at desc,id desc limit 1"
    ).fetchone()
    return _view(row) if row is not None else None


def start(conn: sqlite3.Connection, topic: str, size: int, rubric: str) -> dict:
    if size not in _SIZES or rubric not in _RUBRICS:
        raise PyqError("Choose 5, 10, or 20 questions and one practice rubric.")
    with transaction(conn):
        opened = active(conn)
        if opened is not None:
            if (topic, size, rubric) == (opened["topic_id"], opened["size"], opened["rubric"]):
                return opened
            raise SectionalConflict("Finish your open mini-mock before starting another.")
        node = conn.execute("select title from syllabus_node where id=?", (topic,)).fetchone()
        if node is None:
            raise PyqError("Choose an available syllabus topic.")
        items = []
        for row in conn.execute(
            "select p.id from pyq p join pyq_tag t on t.pyq_id=p.id "
            "where t.node_id=? and t.status='accepted' and p.phase='prelims' and p.paper='gs-paper-1' "
            "and p.status='verified' and p.answer_source='owner-verified' and p.answer is not null "
            "order by p.year desc,p.number,p.id",
            (topic,),
        ):
            q = _read_question(conn, row["id"])
            if q is None or not _eligible(q):
                continue
            items.append(_slot(q, len(items) + 1))
            if len(items) == size:
                break
        if len(items) != size:
            raise PyqError(
                f"This topic has only {len(items)} owner-confirmed questions. Choose a smaller set."
            )
        return _insert_run(conn, topic, node["title"], size, rubric, items)


def _slot(q: dict, position: int) -> dict:
    return {
        "position": position,
        "question_id": q["id"],
        "year": q["year"],
        "number": q["number"],
        "page": q["page"],
        "stem": q["stem"],
        "options": q["options"],
        "source_url": q["source_url"],
        "revision": question_revision(q),
    }


def _insert_run(
    conn: sqlite3.Connection, topic: str, title: str, size: int, rubric: str, items: list[dict]
) -> dict:
    at = datetime.now(UTC)
    expires = at + timedelta(seconds=_SECONDS_PER_ITEM * size)
    rid = str(uuid4())
    conn.execute(
        "insert into pyq_sectional(id,topic_id,topic_title,item_count,rubric,started_at,"
        "expires_at,items_json) "
        "values (?,?,?,?,?,?,?,?)",
        (rid, topic, title, size, rubric, at.isoformat(), expires.isoformat(), json.dumps(items)),
    )
    return _view(_row(conn, rid))


def _custom_plan(
    conn: sqlite3.Connection, *, paper: str, year: int | None, node: str | None, size: int, rubric: str
) -> tuple[dict, str, list[dict]]:
    if size not in _SIZES or rubric not in _RUBRICS:
        raise PyqError("Choose 5, 10, or 20 questions and one practice rubric.")
    prefix, conditions, args, nodes = selection(conn, paper=paper, year=year, node=node)
    title = "Custom GS I mock" if paper == "gs-paper-1" else "Custom CSAT mock"
    if year is not None:
        title += f" · {year}"
    if node is not None:
        title += f" · {next(item['title'] for item in nodes if item['id'] == node)}"
    selected = []
    identities = []
    if paper == "gs-paper-1":
        conditions.append("p.status='verified' and p.answer_source='owner-verified' and p.answer is not null")
        where = " and ".join(conditions)
        for row in conn.execute(
            f"{prefix}eligible as (select p.* from pyq p where {where} and not exists "
            "(select 1 from platform_report where kind='pyq' and target=p.id)) "
            "select * from eligible order by year desc, number, id",
            args,
        ):
            q = question_from_row(row)
            if not _eligible(q):
                continue
            identities.append((q["id"], question_revision(q)))
            if len(selected) < size:
                selected.append(_slot(q, len(selected) + 1))
    eligible = len(identities)
    reason = None
    if paper == "csat":
        reason = "Scored custom mocks currently support owner-confirmed GS I only; CSAT is browse-only."
    elif eligible < size:
        reason = f"Only {eligible} eligible questions match. Choose a smaller quota or change the filters."
    # Binds the exact preview to the filters and current eligible revisions, not a credential.
    payload = json.dumps([paper, year, node, size, rubric, title, identities])
    preview_id = hashlib.sha256(payload.encode()).hexdigest()
    return (
        {"eligible": eligible, "can_start": reason is None, "preview_id": preview_id, "reason": reason},
        title,
        selected,
    )


def preview_custom(conn: sqlite3.Connection, **filters) -> dict:
    preview, _, _ = _custom_plan(conn, **filters)
    return preview


def start_custom(conn: sqlite3.Connection, preview_id: str, **filters) -> dict:
    with transaction(conn):
        topic = f"custom:{preview_id}"
        opened = active(conn)
        preview, title, items = _custom_plan(conn, **filters)
        if preview["preview_id"] != preview_id:
            raise SectionalConflict("Your eligible questions or filters changed. Preview this mock again.")
        if not preview["can_start"]:
            raise PyqError(preview["reason"])
        if opened is not None:
            if opened["topic_id"] == topic:
                return opened
            raise SectionalConflict("Finish your open mini-mock before starting another.")
        return _insert_run(conn, topic, title, filters["size"], filters["rubric"], items)


def choose(conn: sqlite3.Connection, rid: str, position: int, choice: str | None) -> dict:
    if choice is not None and choice not in CHOICES:
        raise PyqError("Choose one option or clear it.")
    with transaction(conn):
        row = _row(conn, rid)
        now = datetime.now(UTC)
        if row["finished_at"]:
            raise SectionalConflict("This mini-mock already has a final receipt.")
        choices = json.loads(row["choices_json"])
        if _missing_timing(row, choices, now):
            raise SectionalConflict(
                "Finish this earlier run before making more edits; its choices lack timing evidence."
            )
        if now >= datetime.fromisoformat(row["expires_at"]):
            raise SectionalConflict("Time is up. Finish using the answers already saved.")
        if not 1 <= position <= row["item_count"]:
            raise PyqError("That question is outside the mini-mock.")
        # A clear is a timed choice event too, so rollback cannot undo its ordering.
        choices[str(position)] = {"choice": choice, "saved_at": now.isoformat()}
        conn.execute("update pyq_sectional set choices_json=? where id=?", (json.dumps(choices), rid))
        return {"run_id": rid, "position": position, "choice": choice}


def _grade(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    answers = []
    invalid = []
    choices = json.loads(row["choices_json"])
    counts: Counter[str] = Counter()
    for slot in json.loads(row["items_json"]):
        p = slot["position"]
        q = _read_question(conn, slot["question_id"])
        if q is None or not _eligible(q) or question_revision(q) != slot["revision"]:
            invalid.append(p)
            continue
        actual = owner_answer(q)
        chosen = _choice(choices.get(str(p)))
        outcome = "skipped" if chosen is None else ("correct" if chosen == actual else "incorrect")
        counts[outcome] += 1
        answers.append({"position": p, "choice": chosen, "correct_choice": actual, "outcome": outcome})
    if invalid:
        return {
            "status": "invalidated",
            "invalidated_items": invalid,
            "invalidated_reason": "changed_revision",
            "result": None,
        }
    penalty = 2 if row["rubric"] == "negative_third" else 0
    score = {
        "points_thirds": counts["correct"] * 6 - counts["incorrect"] * penalty,
        "max_points_thirds": row["item_count"] * 6,
        **{name: counts[name] for name in ("correct", "incorrect", "skipped")},
        "answers": answers,
    }
    return {"result": score, "invalidated_items": []}


def finish(conn: sqlite3.Connection, rid: str) -> dict:
    with transaction(conn):
        return _finish_locked(conn, rid)


def invalidate_reported(conn: sqlite3.Connection, qid: str) -> None:
    run = active(conn)
    if run and any(item["question_id"] == qid for item in run["items"]):
        _finish_locked(conn, run["run_id"])


def _finish_locked(conn: sqlite3.Connection, rid: str) -> dict:
    row = _row(conn, rid)
    if row["finished_at"]:
        return _view(row)
    now = datetime.now(UTC)
    missing = _missing_timing(row, json.loads(row["choices_json"]), now)
    receipt = (
        {
            "status": "invalidated",
            "invalidated_reason": "missing_timing",
            "invalidated_items": missing,
            "result": None,
        }
        if missing
        else _grade(conn, row)
    )
    receipt.setdefault(
        "status", "timed_out" if now >= datetime.fromisoformat(row["expires_at"]) else "finished"
    )
    conn.execute(
        "update pyq_sectional set finished_at=?, receipt_json=? where id=?",
        (now.isoformat(), json.dumps(receipt), rid),
    )
    return _view(_row(conn, rid))


def _totals() -> dict:
    return {
        "runs": 0,
        "scored_runs": 0,
        "invalidated_runs": 0,
        "questions": 0,
        "attempted": 0,
        "correct": 0,
        "incorrect": 0,
        "skipped": 0,
        "total_seconds": 0.0,
    }


def _finish_totals(totals: dict) -> dict:
    attempted, questions = totals["attempted"], totals["questions"]
    return {
        **totals,
        "accuracy_pct": round(100 * totals["correct"] / attempted) if attempted else None,
        "total_seconds": round(totals["total_seconds"], 1),
        "avg_seconds_per_question": round(totals["total_seconds"] / questions, 1) if questions else None,
    }


def _receipt(row: sqlite3.Row) -> dict:
    try:
        receipt = json.loads(row["receipt_json"]) if row["receipt_json"] else {}
    except json.JSONDecodeError:
        return {}
    return receipt if isinstance(receipt, dict) else {}


def _scored_result(receipt: dict, size: int) -> dict | None:
    """The stored grade, only when its counts are whole and fit the run size."""
    result = receipt.get("result")
    if not isinstance(result, dict):
        return None
    counts = [result.get(name) for name in ("correct", "incorrect", "skipped")]
    # Counts must account for every question: a short sum would inflate accuracy.
    if (
        size <= 0
        or any(not isinstance(n, int) or isinstance(n, bool) or n < 0 for n in counts)
        or sum(counts) != size
    ):
        return None
    points = [result.get(name) for name in ("points_thirds", "max_points_thirds")]
    if any(not isinstance(n, int) or isinstance(n, bool) for n in points):
        return None
    names = ("points_thirds", "max_points_thirds", "correct", "incorrect", "skipped")
    return {name: result[name] for name in names}


def _aware(value: object) -> datetime | None:
    """Parse a stored timestamp as aware; legacy naive values were written in UTC."""
    try:
        parsed = datetime.fromisoformat(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _duration_seconds(row: sqlite3.Row) -> float:
    """Time inside the deadline; finishing late after a timeout adds nothing."""
    started = _aware(row["started_at"])
    finished, expires = _aware(row["finished_at"]), _aware(row["expires_at"])
    if started is None or finished is None or expires is None:
        return 0.0
    return max(0.0, (min(finished, expires) - started).total_seconds())


def aggregate(conn: sqlite3.Connection, limit: int = 50) -> dict:
    """M15.4 read-only history: per-topic and combined accuracy, time per question.

    Accuracy is correct over attempted (correct + incorrect), matching practice
    insights; skipped stays visible in its own count. Invalidated runs appear in
    history and run counts but never in accuracy or time totals. The active run
    is excluded. ``limit`` caps only the history list, never the totals.
    """
    combined = _totals()
    topics: dict[str, dict] = {}
    history = []
    rows = conn.execute(
        "select id,topic_id,topic_title,item_count,rubric,started_at,expires_at,finished_at,receipt_json "
        "from pyq_sectional where finished_at is not null"
    ).fetchall()
    # Order by the finished instant, not its string form: offsets make those differ.
    rows.sort(
        key=lambda row: ((_aware(row["finished_at"]) or datetime.min.replace(tzinfo=UTC)), row["id"]),
        reverse=True,
    )
    for row in rows:
        raw_size = row["item_count"]
        size = raw_size if isinstance(raw_size, int) and not isinstance(raw_size, bool) else 0
        receipt = _receipt(row)
        result = _scored_result(receipt, size)
        status = receipt.get("status")
        known = status in ("finished", "timed_out", "invalidated")
        if not known or (status == "invalidated") != (result is None):
            status, result = "invalidated", None
        duration = _duration_seconds(row)
        topic = topics.setdefault(
            row["topic_id"],
            {"topic_id": row["topic_id"], "topic_title": row["topic_title"], **_totals()},
        )
        for totals in (combined, topic):
            totals["runs"] += 1
            if result is None:
                totals["invalidated_runs"] += 1
            else:
                totals["scored_runs"] += 1
                totals["questions"] += size
                totals["attempted"] += result["correct"] + result["incorrect"]
                for name in ("correct", "incorrect", "skipped"):
                    totals[name] += result[name]
                totals["total_seconds"] += duration
        if len(history) < limit:
            attempted = result["correct"] + result["incorrect"] if result else 0
            history.append(
                {
                    "run_id": row["id"],
                    "topic_id": row["topic_id"],
                    "topic_title": row["topic_title"],
                    "size": size,
                    "rubric": row["rubric"],
                    "status": status,
                    "started_at": row["started_at"],
                    "finished_at": row["finished_at"],
                    "duration_seconds": round(duration, 1),
                    "seconds_per_question": round(duration / size, 1) if size > 0 else None,
                    "accuracy_pct": round(100 * result["correct"] / attempted) if attempted else None,
                    "result": result,
                }
            )
    ordered = sorted(topics.values(), key=lambda t: (t["topic_title"].casefold(), t["topic_id"]))
    return {
        "combined": _finish_totals(combined),
        "topics": [_finish_totals(topic) for topic in ordered],
        "history": history,
    }
