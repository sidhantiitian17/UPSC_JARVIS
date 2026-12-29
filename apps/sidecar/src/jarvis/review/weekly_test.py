"""M5.6 weekly consolidation test: one lazily created test per ISO week.

Fill order is deliberately conservative and never invents questions:
1. eligible due review cards, under the existing daily allowance (the bounded
   practice design limit), in the existing interleaved order;
2. recorded, source-checked questions that have no review card yet.

Future/suspended cards are not pulled early, due cards beyond today's
allowance are not smuggled in through the second pool, and a pool short of
30 is reported as a shortfall instead of being fake-filled. Submitting stores
a durable practice result only: no FSRS rating, review log, attempt, verified
minutes or XP is written.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta

from jarvis.db.migrate import transaction
from jarvis.gate.evidence import SOURCE_CHECKED
from jarvis.pyq.review_binding import bound_source
from jarvis.review.fsrs_service import (
    REVIEW_EVIDENCE,
    _eligible_due_rows,
    _interleave,
    _manual_source_valid,
    _utc,
)

TARGET = 30


class WeeklyTestConflict(ValueError):
    """This week's test was already submitted."""


@contextmanager
def _write(conn: sqlite3.Connection) -> Iterator[None]:
    if conn.in_transaction:
        yield
        return
    # Non-nested writes share the hardened rollback-on-commit-failure boundary.
    with transaction(conn):
        yield


def _valid_options(options: object, answer_index: object) -> bool:
    return (
        isinstance(options, list)
        and len(options) >= 2
        and all(isinstance(option, str) and option.strip() for option in options)
        and type(answer_index) is int
        and 0 <= answer_index < len(options)
    )


def _snapshot_hash(stem: str, options: list, answer_index: int, source: str) -> str:
    body = json.dumps([stem, options, answer_index, source], ensure_ascii=False)
    return hashlib.sha256(body.encode()).hexdigest()


def _due_pool(conn: sqlite3.Connection, at: datetime) -> list[dict]:
    items = []
    for row in _interleave(_eligible_due_rows(conn, at)):
        try:
            options = json.loads(row["options_json"])
        except (TypeError, ValueError):
            continue  # one corrupt row must not 500 the whole test
        if not isinstance(row["stem"], str) or not row["stem"].strip():
            continue
        if not _valid_options(options, row["answer_index"]):
            continue
        items.append(
            {
                "question_id": row["question_id"],
                "pool": "due",
                "source": row["source"],
                "subject": row["subject_id"] or "unknown",
                "stem": row["stem"],
                "options": options,
                "answer_index": row["answer_index"],
            }
        )
    return items


def _verified_pool(conn: sqlite3.Connection, taken: set[int], needed: int) -> list[dict]:
    if needed <= 0:
        return []
    rows = conn.execute(
        "select q.id,q.source,q.stem,q.options_json,q.answer_index,"
        "(select max(w.created_at) from weekly_test_item i "
        " join weekly_test w on w.id=i.test_id where i.question_id=q.id) as last_used "
        "from question q left join chunk c on c.id=q.source_chunk_id "
        "left join card k on k.question_id=q.id "
        f"where q.kind='mcq' and q.status='active' and k.id is null and ({REVIEW_EVIDENCE}) "
        "order by last_used is not null, last_used, q.id"
    )
    items = []
    for row in rows:
        if row["id"] in taken:
            continue
        try:
            options = json.loads(row["options_json"])
        except (TypeError, ValueError):
            continue
        if not row["stem"].strip() or not _valid_options(options, row["answer_index"]):
            continue
        if row["source"] == "pyq":
            if bound_source(conn, row["id"]) is None:
                continue
        elif not _manual_source_valid(conn, row["id"]):
            continue
        items.append(
            {
                "question_id": row["id"],
                "pool": "verified",
                "source": row["source"],
                "subject": "unknown",
                "stem": row["stem"],
                "options": options,
                "answer_index": row["answer_index"],
            }
        )
        if len(items) >= needed:
            break
    return items


def _week(at: datetime) -> tuple[int, int, str]:
    local = at.astimezone().date()
    iso = local.isocalendar()
    monday = local - timedelta(days=local.isoweekday() - 1)
    return iso.year, iso.week, monday.isoformat()


def _draft_key(iso_year: int, iso_week: int) -> str:
    return f"weekly_test_draft:{iso_year}-W{iso_week:02d}"


def _draft_answers(conn: sqlite3.Connection, test, items: list[dict]) -> list[dict]:
    """Saved in-progress answers for an open test; corrupt drafts read as empty."""
    if test["submitted_at"] is not None:
        return []
    row = conn.execute(
        "select value_json from setting where key=?",
        (_draft_key(test["iso_year"], test["iso_week"]),),
    ).fetchone()
    if not row:
        return []
    try:
        stored = json.loads(row[0])
    except (TypeError, ValueError):
        return []
    if not isinstance(stored, list):
        return []
    valid = {item["question_id"]: len(item["options"]) for item in items}
    out = []
    for entry in stored:
        if not isinstance(entry, dict):
            continue
        qid, chosen = entry.get("question_id"), entry.get("chosen_index")
        if type(qid) is int and type(chosen) is int and qid in valid and 0 <= chosen < valid[qid]:
            out.append({"question_id": qid, "chosen_index": chosen})
    return sorted(out, key=lambda a: a["question_id"])


def save_weekly_test_draft(
    conn: sqlite3.Connection, answers: dict[int, int], now: datetime | None = None
) -> dict:
    """Persist in-progress answers (setting JSON) so a restart restores them."""
    at = _utc(now)
    iso_year, iso_week, _ = _week(at)
    with _write(conn):
        test = conn.execute(
            "select * from weekly_test where iso_year=? and iso_week=?", (iso_year, iso_week)
        ).fetchone()
        if test is None:
            raise WeeklyTestConflict("Open this week's test before saving a draft.")
        if test["submitted_at"] is not None:
            raise WeeklyTestConflict("This week's test was already submitted.")
        items = conn.execute(
            "select * from weekly_test_item where test_id=?", (test["id"],)
        ).fetchall()
        by_question = {item["question_id"]: item for item in items}
        if set(answers) - set(by_question):
            raise ValueError("Answers must belong to this week's test.")
        for question_id, chosen in answers.items():
            try:
                options = json.loads(by_question[question_id]["options_json"])
            except (TypeError, ValueError):
                raise ValueError("Choose a valid option for every answered question.") from None
            if type(chosen) is not int or not 0 <= chosen < len(options):
                raise ValueError("Choose a valid option for every answered question.")
        stored = [
            {"question_id": qid, "chosen_index": answers[qid]} for qid in sorted(answers)
        ]
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (_draft_key(iso_year, iso_week), json.dumps(stored)),
        )
        return _payload(conn, test["id"])


def _payload(conn: sqlite3.Connection, test_id: int) -> dict:
    test = conn.execute("select * from weekly_test where id=?", (test_id,)).fetchone()
    submitted = test["submitted_at"] is not None
    items = []
    for row in conn.execute(
        "select * from weekly_test_item where test_id=? order by position", (test_id,)
    ):
        item = {
            "position": row["position"],
            "question_id": row["question_id"],
            "pool": row["pool"],
            "source": row["source"],
            "subject": row["subject"],
            "stem": row["stem"],
            "options": json.loads(row["options_json"]),
            "chosen_index": row["chosen_index"] if submitted else None,
            "correct": bool(row["correct"]) if submitted and row["correct"] is not None else None,
            "answer_index": None,
            "excluded": bool(row["excluded"]),
            "explanation": None,
            "source_quote": None,
        }
        if submitted and not row["excluded"]:
            reveal = _reveal(conn, row)
            if reveal is not None:
                item.update(reveal)
        items.append(item)
    total = test["item_count"]
    shortfall = test["target"] - total
    return {
        "id": test["id"],
        "iso_year": test["iso_year"],
        "iso_week": test["iso_week"],
        "week_key": f"{test['iso_year']}-W{test['iso_week']:02d}",
        "week_start": test["week_start"],
        "target": test["target"],
        "total": total,
        "shortfall": shortfall,
        "complete": shortfall == 0,
        "message": (
            f"{total} of {test['target']} questions from your recorded pools."
            if shortfall == 0
            else f"Only {total} of {test['target']} questions are available from your "
            "recorded pools; no filler questions were generated."
        ),
        "pools": {"due": test["due_count"], "verified": test["verified_count"]},
        "draft_answers": _draft_answers(conn, test, items),
        "status": "submitted" if submitted else "open",
        "created_at": test["created_at"],
        "submitted_at": test["submitted_at"],
        "result": (
            {
                "correct": test["correct"],
                "total": test["scored_total"],
                "answered": test["answered"],
                "skipped": test["skipped"],
                "excluded": test["excluded"],
            }
            if submitted
            else None
        ),
        "items": items,
    }


def get_or_create_weekly_test(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    """Return this ISO week's test, creating its snapshot on first open."""
    at = _utc(now)
    iso_year, iso_week, week_start = _week(at)
    with _write(conn):
        existing = conn.execute(
            "select id from weekly_test where iso_year=? and iso_week=?", (iso_year, iso_week)
        ).fetchone()
        if existing is not None:
            return _payload(conn, existing["id"])
        due = _due_pool(conn, at)[:TARGET]
        taken = {item["question_id"] for item in due}
        verified = _verified_pool(conn, taken, TARGET - len(due))
        items = due + verified
        cursor = conn.execute(
            "insert into weekly_test(iso_year,iso_week,week_start,target,item_count,"
            "due_count,verified_count,created_at) values (?,?,?,?,?,?,?,?)",
            (
                iso_year,
                iso_week,
                week_start,
                TARGET,
                len(items),
                len(due),
                len(verified),
                at.isoformat(),
            ),
        )
        test_id = cursor.lastrowid
        for position, item in enumerate(items):
            conn.execute(
                "insert into weekly_test_item(test_id,position,question_id,pool,source,"
                "subject,stem,options_json,answer_index,snapshot_hash) values (?,?,?,?,?,?,?,?,?,?)",
                (
                    test_id,
                    position,
                    item["question_id"],
                    item["pool"],
                    item["source"],
                    item["subject"],
                    item["stem"],
                    json.dumps(item["options"], ensure_ascii=False),
                    item["answer_index"],
                    _snapshot_hash(item["stem"], item["options"], item["answer_index"], item["source"]),
                ),
            )
        return _payload(conn, test_id)


def _still_valid(conn: sqlite3.Connection, item: sqlite3.Row) -> bool:
    row = conn.execute(
        "select q.stem,q.options_json,q.answer_index,q.source,q.status,q.kind,"
        "k.suspended from question q left join card k on k.question_id=q.id where q.id=?",
        (item["question_id"],),
    ).fetchone()
    if row is None or row["status"] != "active" or row["kind"] != "mcq" or row["suspended"]:
        return False
    try:
        options = json.loads(row["options_json"])
    except (TypeError, ValueError):
        return False
    if _snapshot_hash(row["stem"], options, row["answer_index"], row["source"]) != item["snapshot_hash"]:
        return False
    if row["source"] == "pyq":
        return bound_source(conn, item["question_id"]) is not None
    checked = conn.execute(
        "select 1 from question q left join chunk c on c.id=q.source_chunk_id "
        f"where q.id=? and ({SOURCE_CHECKED})",
        (item["question_id"],),
    ).fetchone()
    return checked is not None and _manual_source_valid(conn, item["question_id"])


def _reveal(conn: sqlite3.Connection, item: sqlite3.Row) -> dict | None:
    if not _still_valid(conn, item):
        return None
    if item["source"] == "pyq":
        bound = bound_source(conn, item["question_id"])
        explanation, quote = (bound["review_note"], "") if bound else ("", "")
    else:
        row = conn.execute(
            "select explanation,source_quote from question where id=?", (item["question_id"],)
        ).fetchone()
        explanation, quote = row["explanation"] or "", row["source_quote"] or ""
    return {
        "answer_index": item["answer_index"],
        "explanation": explanation,
        "source_quote": quote,
    }


def submit_weekly_test(
    conn: sqlite3.Connection, answers: dict[int, int], now: datetime | None = None
) -> dict:
    """Score this week's open test once and store the durable practice result."""
    at = _utc(now)
    iso_year, iso_week, _ = _week(at)
    with _write(conn):
        test = conn.execute(
            "select * from weekly_test where iso_year=? and iso_week=?", (iso_year, iso_week)
        ).fetchone()
        if test is None:
            raise WeeklyTestConflict("Open this week's test before submitting it.")
        if test["submitted_at"] is not None:
            raise WeeklyTestConflict("This week's test was already submitted.")
        items = conn.execute(
            "select * from weekly_test_item where test_id=? order by position", (test["id"],)
        ).fetchall()
        by_question = {item["question_id"]: item for item in items}
        unknown = set(answers) - set(by_question)
        if unknown:
            raise ValueError("Answers must belong to this week's test.")
        for question_id, chosen in answers.items():
            options = json.loads(by_question[question_id]["options_json"])
            if type(chosen) is not int or not 0 <= chosen < len(options):
                raise ValueError("Choose a valid option for every answered question.")
        correct = answered = excluded = 0
        for item in items:
            if not _still_valid(conn, item):
                excluded += 1
                conn.execute(
                    "update weekly_test_item set excluded=1 where test_id=? and position=?",
                    (test["id"], item["position"]),
                )
                continue
            chosen = answers.get(item["question_id"])
            is_correct = None if chosen is None else int(chosen == item["answer_index"])
            if chosen is not None:
                answered += 1
                correct += is_correct or 0
            conn.execute(
                "update weekly_test_item set chosen_index=?,correct=? where test_id=? and position=?",
                (chosen, is_correct, test["id"], item["position"]),
            )
        scored_total = len(items) - excluded
        # Items cascade-deleted with their question since creation are excluded too.
        excluded += test["item_count"] - len(items)
        conn.execute(
            "update weekly_test set submitted_at=?,correct=?,answered=?,skipped=?,"
            "excluded=?,scored_total=? where id=?",
            (
                at.isoformat(),
                correct,
                answered,
                scored_total - answered,
                excluded,
                scored_total,
                test["id"],
            ),
        )
        conn.execute("delete from setting where key=?", (_draft_key(iso_year, iso_week),))
        return _payload(conn, test["id"])


__all__ = [
    "TARGET",
    "WeeklyTestConflict",
    "get_or_create_weekly_test",
    "save_weekly_test_draft",
    "submit_weekly_test",
]
