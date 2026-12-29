"""FSRS (py-fsrs, MIT) cards, scheduling, the daily review queue and its subject interleaving."""

from __future__ import annotations

import hashlib
import json
import math
import re
import secrets
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta

from fsrs import Card, Rating

from jarvis.gate.evidence import SOURCE_CHECKED
from jarvis.library.annotations import AnnotationConflict, preview
from jarvis.pyq.review_binding import bound_source, require_bound_source
from jarvis.review.cycles import current_binding
from jarvis.review.objective import previous_delay
from jarvis.review.personal import scheduler
from jarvis.syllabus.active_ontology import CheckedRoster

DEFAULT_DAILY_LIMIT = 40
ANSWER_WINDOW = timedelta(minutes=10)
REVIEW_EVIDENCE = f"q.source='pyq' or ({SOURCE_CHECKED})"


def _utc(now: datetime | None) -> datetime:
    return (now or datetime.now(UTC)).astimezone(UTC)


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


def daily_limit(conn: sqlite3.Connection) -> int:
    # Settings writes validate 5..200; a malformed stored value must not take
    # the whole review queue down or admit an unbounded session.
    try:
        value = _setting(conn, "review_daily_limit")
    except (TypeError, ValueError):
        return DEFAULT_DAILY_LIMIT
    return value if type(value) is int and 1 <= value <= 200 else DEFAULT_DAILY_LIMIT


def _instant(raw: object) -> datetime | None:
    """Parse a stored timestamp as an instant, whatever offset it was written with."""
    if not isinstance(raw, str):
        return None
    try:
        parsed = datetime.fromisoformat(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    return parsed.astimezone(UTC) if parsed.utcoffset() is not None else None


def _card_state(raw: object) -> Card | None:
    """Stored FSRS state, or None when it cannot be scheduled safely."""
    try:
        data = json.loads(raw)  # type: ignore[arg-type]
        # py-fsrs silently maps a stored difficulty of 0 to None, so the raw
        # value must be range-checked before it is parsed into a Card.
        if isinstance(data, dict) and data.get("difficulty") is not None:
            difficulty = data["difficulty"]
            if type(difficulty) not in (int, float) or not 1 <= difficulty <= 10:
                return None
        card = Card.from_dict(data)
    except (TypeError, ValueError, KeyError, OverflowError, AttributeError):
        return None
    if card.due is None or card.due.utcoffset() is None:
        return None
    if card.last_review is not None and card.last_review.utcoffset() is None:
        return None
    for value in (card.stability, card.difficulty):
        if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
            return None
    if card.stability is not None and card.stability <= 0:
        return None
    # FSRS difficulty lives in 1..10 (calibration rejects snapshots outside it);
    # scheduling a corrupt value would clamp it and can wipe the stability.
    if card.difficulty is not None and not 1 <= card.difficulty <= 10:
        return None
    if card.step is not None and card.step < 0:
        return None
    return card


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


def _manual_source_valid(conn: sqlite3.Connection, question_id: int) -> bool:
    row = conn.execute(
        "select value_json from setting where key=?", (f"manual_recall_source:{question_id}",)
    ).fetchone()
    if not row:
        return True
    try:
        identity = json.loads(row["value_json"])
        question = conn.execute(
            "select q.source_chunk_id,c.document_id from question q "
            "join chunk c on c.id=q.source_chunk_id where q.id=?",
            (question_id,),
        ).fetchone()
        if not question or (question["source_chunk_id"], question["document_id"]) != (
            identity["chunk_id"],
            identity["document_id"],
        ):
            return False
        source = preview(conn, identity["document_id"], identity["chunk_id"])
        return source["source_digest"] == identity["source_digest"]
    except (KeyError, TypeError, ValueError, AnnotationConflict):
        return False


def enroll_source_card(conn: sqlite3.Connection, question_id: int, now: datetime | None = None) -> int:
    """Explicitly saved, source-checked card. No review or rating is invented."""
    accepted = conn.execute(
        "select q.id from question q join chunk c on c.id=q.source_chunk_id "
        f"where q.id=? and q.status='active' and ({SOURCE_CHECKED})",
        (question_id,),
    ).fetchone()
    if accepted is None:
        raise KeyError(question_id)
    row = conn.execute("select id, suspended from card where question_id=?", (question_id,)).fetchone()
    if row is not None:
        if row["suspended"]:
            raise ValueError("This card is suspended.")
        return row["id"]
    at = _utc(now)
    card = Card(due=at)
    cur = conn.execute(
        "insert into card(question_id,due,state_json,created_at,subject_id) values (?,?,?,?,?)",
        (question_id, at.isoformat(), json.dumps(card.to_dict()), at.isoformat(), None),
    )
    return cur.lastrowid


def enroll_pyq_card(
    conn: sqlite3.Connection, question_id: int, subject_id: str | None, now: datetime | None = None
) -> int:
    """Explicitly enrol one bound owner-confirmed PYQ. No review or rating is invented."""
    require_bound_source(conn, question_id)
    row = conn.execute("select id, suspended from card where question_id=?", (question_id,)).fetchone()
    if row is not None:
        if row["suspended"]:
            raise ValueError("This card is suspended.")
        return row["id"]
    at = _utc(now)
    card = Card(due=at)
    cur = conn.execute(
        "insert into card(question_id,due,state_json,created_at,subject_id) values (?,?,?,?,?)",
        (question_id, at.isoformat(), json.dumps(card.to_dict()), at.isoformat(), subject_id),
    )
    return cur.lastrowid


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
        card, _ = scheduler(conn).review_card(Card(), Rating.Again, at)
        cur = conn.execute(
            "insert into card(question_id,due,state_json,created_at,subject_id) values (?,?,?,?,?)",
            (question_id, card.due.isoformat(), json.dumps(card.to_dict()), at.isoformat(), subject_id),
        )
        return cur.lastrowid
    before = row["state_json"]
    # An unschedulable stored state must not block the gate/PYQ lapse forever:
    # restart this card as new (the old state stays in the review log below).
    card, _ = scheduler(conn).review_card(_card_state(before) or Card(), Rating.Again, at)
    conn.execute(
        "update card set due = ?, state_json = ?, suspended = 0, "
        "subject_id = coalesce(?, subject_id) where id = ?",
        (card.due.isoformat(), json.dumps(card.to_dict()), subject_id, row["id"]),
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
    question = conn.execute(
        "select stem,options_json,answer_index,explanation,source_quote from question where id=?",
        (row["question_id"],),
    ).fetchone()
    generation = [
        card_id,
        row["question_id"],
        row["due"],
        row["created_at"],
        row["state_json"],
        latest,
        list(question) if question else None,
    ]
    return hashlib.sha256(json.dumps(generation, ensure_ascii=False).encode()).hexdigest()


def rate_card(
    conn: sqlite3.Connection,
    card_id: int,
    rating: int,
    now: datetime | None = None,
    *,
    expected_revision: str | None = None,
    objective: tuple[str, bool, int | None] | None = None,
    cycle_binding: dict | None = None,
) -> dict:
    if objective is not None and not conn.in_transaction:
        raise RuntimeError("Objective evidence requires a scheduling transaction.")
    if rating not in (1, 2, 3, 4):
        raise ValueError("rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)")
    row = conn.execute(
        "select k.*, k.id as card_id, q.source, q.status as question_status, "
        f"({REVIEW_EVIDENCE}) as evidence_ok "
        "from practice_card k "
        "join question q on q.id=k.question_id left join chunk c on c.id=q.source_chunk_id where k.id=?",
        (card_id,),
    ).fetchone()
    if row is None:
        raise KeyError(card_id)
    if row["suspended"] or row["question_status"] != "active":
        raise ValueError("This review card is no longer active.")
    if not row["evidence_ok"] or not _manual_source_valid(conn, row["question_id"]):
        raise KeyError(card_id)
    if row["source"] == "pyq":
        require_bound_source(conn, row["question_id"])
    if expected_revision is not None and expected_revision != _revision(conn, row):
        raise StaleReview("This card has changed or already been rated. Reload the review queue.")
    state = _card_state(row["state_json"])
    if state is None:
        raise ValueError("This review card's schedule is unavailable.")
    at = _utc(now)
    card, _ = scheduler(conn).review_card(state, Rating(rating), at)
    days = (card.due - at).total_seconds() / 86400
    conn.execute(
        "update card set due = ?, state_json = ? where id = ?",
        (card.due.isoformat(), json.dumps(card.to_dict()), card_id),
    )
    receipt = conn.execute(
        "insert into review_log(card_id,rating,reviewed_at,scheduled_days,state_before_json) "
        "values (?,?,?,?,?)",
        (card_id, rating, at.isoformat(), days, row["state_json"]),
    )
    if objective is not None:
        answered_at, correct, elapsed = objective
        conn.execute(
            "insert into review_objective_evidence(review_log_id,answered_at,correct,elapsed_seconds) "
            "values (?,?,?,?)",
            (receipt.lastrowid, answered_at, int(correct), elapsed),
        )
        if cycle_binding is not None:
            conn.execute(
                "insert into review_cycle_binding(review_log_id,node_id,fingerprint) values (?,?,?)",
                (receipt.lastrowid, cycle_binding["node_id"], cycle_binding["fingerprint"]),
            )
    return {"card_id": card_id, "due": card.due.isoformat(), "interval_days": round(days, 3)}


def _day_start(at: datetime) -> datetime:
    # Resolve midnight with the device timezone's rules for that wall time,
    # rather than carrying the current instant's (possibly different) fixed offset.
    today = at.astimezone().date()
    return datetime.combine(today, time.min).astimezone(UTC)


def reviewed_today(conn: sqlite3.Connection, at: datetime) -> int:
    return len(_reviewed_ids(conn, _utc(at)))


def _due_rows(conn: sqlite3.Connection, at: datetime) -> list[dict]:
    due = conn.execute(
        "select k.id as card_id, k.question_id, k.due, k.created_at, k.state_json, k.subject_id, "
        "q.stem, q.options_json, q.answer_index, "
        "q.explanation, q.source_quote, q.source from practice_card k "
        "join question q on q.id=k.question_id "
        "left join chunk c on c.id=q.source_chunk_id "
        # Widened text bound plus a coarse julianday prefilter (so tomorrow's
        # cards skip the evidence proof); the parsed-instant check below is
        # authoritative, so offset-written due times are neither admitted
        # early nor missed.
        "where k.suspended=0 and q.status='active' and k.due<=? "
        f"and julianday(k.due) <= julianday(?) + 0.001 and ({REVIEW_EVIDENCE}) order by k.due,k.id",
        ((at + timedelta(days=1)).isoformat(), at.isoformat()),
    )
    rows = []
    for row in due:
        item = dict(row)
        due_at = _instant(item["due"])
        if due_at is None or due_at > at:
            continue
        item["_due_at"] = due_at
        if not _manual_source_valid(conn, item["question_id"]):
            continue
        item["pyq_source"] = None
        if item["source"] == "pyq":
            bound = bound_source(conn, item["question_id"])
            if bound is None:
                continue
            item["explanation"] = bound.pop("review_note")
            item["source_quote"] = ""
            item["pyq_source"] = bound
        rows.append(item)
    rows.sort(key=lambda item: (item["_due_at"], item["card_id"]))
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
        options = [(b[0].get("_due_at") or b[0]["due"], s) for s, b in buckets.items() if b and s != banned]
        if not options:  # only the banned subject is left
            options = [(b[0].get("_due_at") or b[0]["due"], s) for s, b in buckets.items() if b]
        _, subject = min(options)
        out.append(buckets[subject].pop(0))
    return out


def _eligible_due_rows(conn: sqlite3.Connection, at: datetime) -> list[dict]:
    allowance = max(0, daily_limit(conn) - reviewed_today(conn, at))
    # Distinct card cap: due relearning cards already counted today do not consume another slot.
    today_ids = _reviewed_ids(conn, at)
    rows = []
    for row in _due_rows(conn, at):
        if _card_state(row["state_json"]) is None:
            continue  # cannot be rated; must not consume allowance or strand a session
        if row["card_id"] in today_ids:
            rows.append(row)
        elif allowance > 0:
            rows.append(row)
            allowance -= 1
    return rows


def eligible_queue_count(conn: sqlite3.Connection, now: datetime | None = None) -> int:
    """Count the same currently admitted due rows as the queue, without revealing evidence."""
    return len(_eligible_due_rows(conn, _utc(now)))


def queue(conn: sqlite3.Connection, now: datetime | None = None) -> list[dict]:
    rows = _interleave(_eligible_due_rows(conn, _utc(now)))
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


def _reviewed_ids(conn: sqlite3.Connection, at: datetime) -> set[int]:
    start = _day_start(at)
    # Widen the text window, then compare parsed instants: receipts written
    # with a non-UTC offset must count by when they happened, not by spelling.
    return {
        row[0]
        for row in conn.execute(
            "select card_id, reviewed_at from review_log where reviewed_at between ? and ?",
            ((start - timedelta(days=1)).isoformat(), (at + timedelta(days=1)).isoformat()),
        )
        if (instant := _instant(row[1])) is not None and start <= instant <= at
    }


def _answer_key(card_id: int) -> str:
    return f"review_pending_answer:{card_id}"


def _has_exposure(conn: sqlite3.Connection, card_id: int, revision: str) -> bool:
    return (
        conn.execute(
            "select 1 from review_generation_exposure where card_id=? and revision=?",
            (card_id, revision),
        ).fetchone()
        is not None
    )


def _mark_exposure(conn: sqlite3.Connection, card_id: int, revision: str) -> None:
    """Non-authorizing tombstone: no answer text, choice, token, score or scheduling state."""
    conn.execute(
        "insert into review_generation_exposure(card_id,revision) values(?,?) "
        "on conflict(card_id,revision) do nothing",
        (card_id, revision),
    )


def preserve_pending_exposures(conn: sqlite3.Connection) -> None:
    """In a backup copy, retain actual current-generation pending exposure before tokens are stripped."""
    candidates = conn.execute(
        "select key,value_json from setting where key glob 'review_pending_answer:*'"
    ).fetchall()
    for key, value in candidates:
        try:
            card_id = int(key.removeprefix("review_pending_answer:"))
            if card_id <= 0 or key != _answer_key(card_id):
                continue
            pending = json.loads(value)
            revision = pending["revision"]
            token = pending["answer_receipt"]
            answered = datetime.fromisoformat(pending["answered_at"])
            date.fromisoformat(pending["local_day"])
            if (
                not isinstance(revision, str)
                or not re.fullmatch(r"[0-9a-f]{64}", revision)
                or not isinstance(token, str)
                or not re.fullmatch(r"[0-9a-f]{64}", token)
                or type(pending["chosen_index"]) is not int
                or not 0 <= pending["chosen_index"] < 4
                or answered.utcoffset() is None
            ):
                continue
            card = conn.execute(
                "select id,question_id,due,created_at,state_json from card where id=?", (card_id,)
            ).fetchone()
            if card is None:
                continue
            fields = dict(
                zip(("card_id", "question_id", "due", "created_at", "state_json"), card, strict=True)
            )
            if _revision(conn, fields) == revision:
                _mark_exposure(conn, card_id, revision)
        except (KeyError, ValueError, TypeError, OverflowError):
            continue


def _first_response(conn: sqlite3.Connection, card_id: int, revision: str) -> bool:
    """An answer after an observed same-generation reveal is not an app-tracked first answer."""
    if _has_exposure(conn, card_id, revision):
        return False
    prior = conn.execute("select value_json from setting where key=?", (_answer_key(card_id),)).fetchone()
    if prior is None:
        return True
    try:
        data = json.loads(prior[0])
        older = data["revision"]
        return (
            isinstance(older, str) and re.fullmatch(r"[0-9a-f]{64}", older) is not None and older != revision
        )
    except (ValueError, TypeError, KeyError):
        return False


def _answer_record(conn: sqlite3.Connection, card_id: int, revision: str, at: datetime) -> dict | None:
    row = conn.execute("select value_json from setting where key=?", (_answer_key(card_id),)).fetchone()
    if row is None:
        return None
    try:
        data = json.loads(row[0])
        if data["revision"] != revision:
            return None
        if type(data["chosen_index"]) is not int or not 0 <= data["chosen_index"] < 4:
            return None
        receipt = data["answer_receipt"]
        if not isinstance(receipt, str) or not re.fullmatch(r"[0-9a-f]{64}", receipt):
            return None
        answered = datetime.fromisoformat(data["answered_at"])
        if answered.utcoffset() is None or not timedelta(0) <= at - answered < ANSWER_WINDOW:
            return None
        if data["local_day"] != at.astimezone().date().isoformat():
            return None
        return data
    except (ValueError, TypeError, KeyError, OverflowError):
        # Legacy/malformed pending answers were never fresh authority.
        return None


def _answer_index(conn: sqlite3.Connection, card_id: int, revision: str, at: datetime) -> int | None:
    record = _answer_record(conn, card_id, revision, at)
    return record["chosen_index"] if record is not None else None


def public_queue(conn: sqlite3.Connection, now: datetime | None = None) -> list[dict]:
    at = _utc(now)
    rows = queue(conn, at)
    return [
        {
            **{
                key: value
                for key, value in row.items()
                if key not in {"answer_index", "explanation", "source_quote"}
            },
            "answered_index": _answer_index(conn, row["card_id"], row["revision"], at),
        }
        for row in rows
    ]


def shutdown_queue(conn: sqlite3.Connection) -> list[dict]:
    """Read-only shortlist in normal queue order; never advance or reveal a card."""
    return [
        row for row in public_queue(conn)
        if row["answered_index"] is None and _first_response(conn, row["card_id"], row["revision"])
    ][:5]


def _eligible_row(conn: sqlite3.Connection, card_id: int, revision: str, at: datetime) -> dict:
    card = conn.execute(
        "select k.due,k.question_id,q.source from practice_card k "
        "join question q on q.id=k.question_id where k.id=?",
        (card_id,),
    ).fetchone()
    if card is None:
        raise KeyError(card_id)
    if card["source"] == "pyq":
        require_bound_source(conn, card["question_id"])
    due_at = _instant(card["due"])
    if due_at is None or due_at > at:
        raise StaleReview("This card is not due yet. Reload the review queue.")
    row = next((r for r in _due_rows(conn, at) if r["card_id"] == card_id), None)
    if row is None:
        raise KeyError(card_id)
    if _card_state(row["state_json"]) is None:
        raise StaleReview("This card's schedule is unavailable. Reload the review queue.")
    if _revision(conn, row) != revision:
        raise StaleReview("This card has changed. Reload the review queue.")
    today = _reviewed_ids(conn, at)
    if card_id not in today and len(today) >= daily_limit(conn):
        raise StaleReview("Today's distinct-card review limit is reached.")
    return row


def _reveal_fields(row: dict) -> dict:
    return {
        "answer_index": row["answer_index"],
        "explanation": row["explanation"] or "",
        "source_quote": row["source_quote"] or "",
    }


def _validated_reveal_fields(row: dict) -> dict:
    fields = _reveal_fields(row)
    options = json.loads(row["options_json"])
    if (
        type(fields["answer_index"]) is not int
        or not isinstance(options, list)
        or not 0 <= fields["answer_index"] < len(options)
        or not isinstance(fields["explanation"], str)
        or not isinstance(fields["source_quote"], str)
    ):
        raise ValueError("Recorded answer is unavailable.")
    return fields


def reveal_preview(conn: sqlite3.Connection, card_id: int, revision: str) -> dict:
    """No-credit preview; only a served valid reveal leaves a non-authorizing exposure marker."""
    row = _eligible_row(conn, card_id, revision, _utc(None))
    fields = _validated_reveal_fields(row)
    _mark_exposure(conn, card_id, revision)
    return fields


def submit_review_answer(
    conn: sqlite3.Connection,
    card_id: int,
    revision: str,
    chosen: int,
    *,
    resume: bool = False,
    first_response_only: bool = False,
    roster: CheckedRoster | None = None,
) -> dict:
    at = _utc(None)
    row = _eligible_row(conn, card_id, revision, at)
    options = json.loads(row["options_json"])
    if type(chosen) is not int or not 0 <= chosen < len(options):
        raise ValueError("Choose a valid option.")
    fields = _validated_reveal_fields(row)
    existing = _answer_record(conn, card_id, revision, at)
    if first_response_only and (
        resume or existing is not None or not _first_response(conn, card_id, revision)
    ):
        raise StaleReview("This card no longer has an unexposed first answer.")
    if existing is None and resume:
        raise StaleReview("Your answer expired. Reload the queue and answer again.")
    if existing is not None and existing["chosen_index"] != chosen:
        raise StaleReview("Your first answer is already recorded for this card.")
    if existing is None:
        existing = {
            "revision": revision,
            "chosen_index": chosen,
            "answered_at": at.isoformat(),
            "local_day": at.astimezone().date().isoformat(),
            "answer_receipt": secrets.token_hex(32),
            "first_response": _first_response(conn, card_id, revision),
            "shutdown_response": first_response_only,
            "cycle_binding": current_binding(conn, row["question_id"], roster=roster)
            if row["source"] == "pyq"
            else None,
        }
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (_answer_key(card_id), json.dumps(existing)),
        )
    elif not _has_exposure(conn, card_id, revision):
        # A pre-tombstone pending response is known exposure, not a new objective first response.
        existing["first_response"] = False
        conn.execute(
            "update setting set value_json=? where key=?", (json.dumps(existing), _answer_key(card_id))
        )
    _mark_exposure(conn, card_id, revision)
    return {
        "chosen_index": chosen,
        "answer_receipt": existing["answer_receipt"],
        "correct": chosen == row["answer_index"],
        **fields,
    }


def rate_answered_card(
    conn: sqlite3.Connection,
    card_id: int,
    revision: str,
    rating: int,
    answer_receipt: str | None,
    *,
    first_response_only: bool = False,
    roster: CheckedRoster | None = None,
) -> dict:
    at = _utc(None)
    row = _eligible_row(conn, card_id, revision, at)
    record = _answer_record(conn, card_id, revision, at)
    if record is None or record["answer_receipt"] != answer_receipt:
        raise StaleReview("Your answer expired or changed. Reload the queue and answer again.")
    if first_response_only and not (
        record.get("shutdown_response") is True
        and record.get("first_response") is True
        and _has_exposure(conn, card_id, revision)
    ):
        raise StaleReview("This receipt is not a fresh shutdown answer.")
    correct = record["chosen_index"] == row["answer_index"]
    if not correct and rating != 1:
        raise StaleReview("An incorrect objective answer must be rated Again.")
    objective = None
    cycle_binding = None
    # The authoritative answer time was pinned at first response, not at rating.
    # Legacy and expired replacement answers remain unlabelled.
    if record.get("first_response") is True and _has_exposure(conn, card_id, revision):
        answered = datetime.fromisoformat(record["answered_at"])
        objective = (answered.isoformat(), correct, previous_delay(conn, card_id, answered))
        if row["source"] == "pyq":
            binding = current_binding(conn, row["question_id"], roster=roster)
            if binding is not None and binding == record.get("cycle_binding"):
                cycle_binding = binding
    result = rate_card(
        conn,
        card_id,
        rating,
        at,
        expected_revision=revision,
        objective=objective,
        cycle_binding=cycle_binding,
    )
    conn.execute("delete from setting where key=?", (_answer_key(card_id),))
    return result
