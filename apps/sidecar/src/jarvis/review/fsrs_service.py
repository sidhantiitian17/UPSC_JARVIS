"""FSRS (py-fsrs, MIT) cards, scheduling, the daily review queue and its subject interleaving."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, datetime, time

from fsrs import Card, Rating, Scheduler

from jarvis.gate.evidence import SOURCE_CHECKED
from jarvis.pyq.review_binding import bound_source, require_bound_source

DEFAULT_DAILY_LIMIT = 40
_scheduler = Scheduler()
REVIEW_EVIDENCE = f"q.source='pyq' or ({SOURCE_CHECKED})"


def _utc(now: datetime | None) -> datetime:
    return (now or datetime.now(UTC)).astimezone(UTC)


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


def daily_limit(conn: sqlite3.Connection) -> int:
    return int(_setting(conn, "review_daily_limit") or DEFAULT_DAILY_LIMIT)


def subject_for_session(conn: sqlite3.Connection, session_id: int) -> str:
    """Subject used to interleave cards: the 'subject' ancestor of the session's first tag (else the tag)."""
    tag = conn.execute(
        "select dst_id from link where src_type='session' and src_id=? and dst_type='node' and kind='tag' "
        "order by rowid limit 1",
        (str(session_id),),
    ).fetchone()
    if tag is None:
        return "unknown"
    node_id: str | None = tag["dst_id"]
    seen = set()
    while node_id and node_id not in seen:
        seen.add(node_id)
        n = conn.execute("select id, parent_id, kind from syllabus_node where id = ?", (node_id,)).fetchone()
        if n is None:
            break
        if n["kind"] == "subject":
            return n["id"]
        node_id = n["parent_id"]
    return tag["dst_id"]


def create_or_lapse_card(
    conn: sqlite3.Connection, question_id: int, subject_id: str | None, now: datetime | None = None
) -> int:
    """A wrong answer: create the card (first FSRS review = Again) or lapse the existing one."""
    evidence = conn.execute(
        "select q.source from question q left join chunk c on c.id=q.source_chunk_id "
        f"where q.id=? and q.status='active' and ({REVIEW_EVIDENCE})",
        (question_id,),
    ).fetchone()
    if evidence is None:
        raise KeyError(question_id)
    if evidence["source"] == "pyq":
        require_bound_source(conn, question_id)
    at = _utc(now)
    row = conn.execute("select * from card where question_id = ?", (question_id,)).fetchone()
    if row is None:
        card, _ = _scheduler.review_card(Card(), Rating.Again, at)
        cur = conn.execute(
            "insert into card(question_id,due,state_json,created_at,subject_id) values (?,?,?,?,?)",
            (question_id, card.due.isoformat(), json.dumps(card.to_dict()), at.isoformat(), subject_id),
        )
        return cur.lastrowid
    before = row["state_json"]
    card, _ = _scheduler.review_card(Card.from_dict(json.loads(before)), Rating.Again, at)
    conn.execute(
        "update card set due = ?, state_json = ?, suspended = 0 where id = ?",
        (card.due.isoformat(), json.dumps(card.to_dict()), row["id"]),
    )
    conn.execute(
        "insert into review_log(card_id,rating,reviewed_at,scheduled_days,state_before_json) "
        "values (?,?,?,?,?)",
        (row["id"], 1, at.isoformat(), (card.due - at).total_seconds() / 86400, before),
    )
    return row["id"]


class StaleReview(ValueError):
    """A queue receipt no longer denotes the current card generation."""


def _revision(conn: sqlite3.Connection, row: sqlite3.Row | dict) -> str:
    card_id = row["card_id"]
    latest = conn.execute("select max(id) from review_log where card_id=?", (card_id,)).fetchone()[0]
    generation = [card_id, row["question_id"], row["due"], row["created_at"], row["state_json"], latest]
    return hashlib.sha256(json.dumps(generation, ensure_ascii=False).encode()).hexdigest()


def rate_card(
    conn: sqlite3.Connection,
    card_id: int,
    rating: int,
    now: datetime | None = None,
    *,
    expected_revision: str | None = None,
) -> dict:
    if rating not in (1, 2, 3, 4):
        raise ValueError("rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)")
    row = conn.execute(
        "select k.*, k.id as card_id, q.source, q.status as question_status, "
        f"({REVIEW_EVIDENCE}) as evidence_ok "
        "from card k "
        "join question q on q.id=k.question_id left join chunk c on c.id=q.source_chunk_id where k.id=?",
        (card_id,),
    ).fetchone()
    if row is None:
        raise KeyError(card_id)
    if row["suspended"] or row["question_status"] != "active":
        raise ValueError("This review card is no longer active.")
    if not row["evidence_ok"]:
        raise KeyError(card_id)
    if row["source"] == "pyq":
        require_bound_source(conn, row["question_id"])
    if expected_revision is not None and expected_revision != _revision(conn, row):
        raise StaleReview("This card has changed or already been rated. Reload the review queue.")
    at = _utc(now)
    card, _ = _scheduler.review_card(Card.from_dict(json.loads(row["state_json"])), Rating(rating), at)
    days = (card.due - at).total_seconds() / 86400
    conn.execute(
        "update card set due = ?, state_json = ? where id = ?",
        (card.due.isoformat(), json.dumps(card.to_dict()), card_id),
    )
    conn.execute(
        "insert into review_log(card_id,rating,reviewed_at,scheduled_days,state_before_json) "
        "values (?,?,?,?,?)",
        (card_id, rating, at.isoformat(), days, row["state_json"]),
    )
    return {"card_id": card_id, "due": card.due.isoformat(), "interval_days": round(days, 3)}


def _day_start(at: datetime) -> datetime:
    # Resolve midnight with the device timezone's rules for that wall time,
    # rather than carrying the current instant's (possibly different) fixed offset.
    today = at.astimezone().date()
    return datetime.combine(today, time.min).astimezone(UTC)


def reviewed_today(conn: sqlite3.Connection, at: datetime) -> int:
    at = _utc(at)
    return conn.execute(
        "select count(distinct card_id) from review_log where reviewed_at between ? and ?",
        (_day_start(at).isoformat(), at.isoformat()),
    ).fetchone()[0]


def _due_rows(conn: sqlite3.Connection, at: datetime) -> list[dict]:
    due = conn.execute(
        "select k.id as card_id, k.question_id, k.due, k.created_at, k.state_json, k.subject_id, "
        "q.stem, q.options_json, q.answer_index, "
        "q.explanation, q.source_quote, q.source from card k join question q on q.id=k.question_id "
        "left join chunk c on c.id=q.source_chunk_id "
        f"where k.suspended=0 and q.status='active' and ({REVIEW_EVIDENCE}) and k.due<=? order by k.due,k.id",
        (at.isoformat(),),
    )
    rows = []
    for row in due:
        item = dict(row)
        item["pyq_source"] = None
        if item["source"] == "pyq":
            bound = bound_source(conn, item["question_id"])
            if bound is None:
                continue
            item["explanation"] = bound.pop("review_note")
            item["source_quote"] = ""
            item["pyq_source"] = bound
        rows.append(item)
    return rows


def _interleave(rows: list[dict]) -> list[dict]:
    """Oldest-due first, but never the same subject more than twice in a row while others remain."""
    buckets: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        buckets[r["subject_id"] or "unknown"].append(r)
    out: list[dict] = []
    while any(buckets.values()):
        banned = None
        if len(out) >= 2 and (out[-1]["subject_id"] or "unknown") == (out[-2]["subject_id"] or "unknown"):
            banned = out[-1]["subject_id"] or "unknown"
        options = [(b[0]["due"], s) for s, b in buckets.items() if b and s != banned]
        if not options:  # only the banned subject is left
            options = [(b[0]["due"], s) for s, b in buckets.items() if b]
        _, subject = min(options)
        out.append(buckets[subject].pop(0))
    return out


def queue(conn: sqlite3.Connection, now: datetime | None = None) -> list[dict]:
    at = _utc(now)
    allowance = max(0, daily_limit(conn) - reviewed_today(conn, at))
    rows = _interleave(_due_rows(conn, at)[:allowance])
    return [
        {
            "card_id": r["card_id"],
            "question_id": r["question_id"],
            "subject": r["subject_id"] or "unknown",
            "due": r["due"],
            "revision": _revision(conn, r),
            "stem": r["stem"],
            "options": json.loads(r["options_json"]),
            "answer_index": r["answer_index"],
            "explanation": r["explanation"] or "",
            "source_quote": r["source_quote"] or "",
            "pyq_source": r["pyq_source"],
        }
        for r in rows
    ]


def stats(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    at = _utc(now)
    limit = daily_limit(conn)
    done = reviewed_today(conn, at)
    return {
        "due_now": len(_due_rows(conn, at)),
        "daily_limit": limit,
        "reviewed_today": done,
        "remaining_today": max(0, limit - done),
        "total_cards": conn.execute("select count(*) from card").fetchone()[0],
    }
