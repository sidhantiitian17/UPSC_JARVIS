"""Build deterministic source-text cloze gates, with source-checked bank items."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime

from jarvis.db.migrate import transaction
from jarvis.gate.cloze_proof import PROOF_PREFIX
from jarvis.gate.evidence import (
    LIVE_PROOF,
    MIN_SOURCE_QUESTIONS,
    SOURCE_CHECKED,
    SOURCE_VALIDATION,
    frozen_membership,
    leave_out_reported,
    read_proof,
    saved_unchecked_attempts,
    scored_set,
)
from jarvis.gate.mix import application_target, due_target
from jarvis.gate.recall import recall_questions
from jarvis.study.sessions import SessionConflict

MIN_Q, MAX_Q = MIN_SOURCE_QUESTIONS, 30


class GateError(ValueError):
    pass


def target_count(chunk_count: int, multiplier: int = 1) -> int:
    base = min(MAX_Q, max(MIN_Q, round(chunk_count * 0.8)))
    return min(MAX_Q, base * max(1, multiplier))


def _now() -> str:
    return datetime.now(UTC).isoformat()


def range_chunks(conn: sqlite3.Connection, session: sqlite3.Row, page_so_far: int = 0) -> list[dict]:
    """The chunks that were read. A session without an end bookmark ends with the page `page_so_far`."""
    s = conn.execute("select page, ordinal from chunk where id = ?", (session["start_chunk_id"],)).fetchone()
    e = conn.execute("select page, ordinal from chunk where id = ?", (session["end_chunk_id"],)).fetchone()
    if s is None:
        return []
    if e is None:
        e = {"page": page_so_far, "ordinal": 2**62}
    rows = conn.execute(
        "select id, page, ordinal, text from chunk where document_id = ? "
        "and (page > ? or (page = ? and ordinal >= ?)) and (page < ? or (page = ? and ordinal <= ?)) "
        "order by page, ordinal",
        (session["document_id"], s["page"], s["page"], s["ordinal"], e["page"], e["page"], e["ordinal"]),
    ).fetchall()
    return [dict(r) for r in rows]


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    if row is None:
        return None
    try:
        return json.loads(row["value_json"])
    except (ValueError, RecursionError):
        return None  # a corrupt setting must not brick the gate


def _store(conn: sqlite3.Connection, q: dict) -> int | None:
    cur = conn.execute(
        "insert into question(kind,source,stem,options_json,answer_index,explanation,source_chunk_id,"
        "source_quote,status,created_at,style,source_validation) values "
        "('mcq','fallback',?,?,?,?,?,?,'active',?,'recall',?)",
        (
            q["stem"],
            json.dumps(q["options"]),
            q["answer_index"],
            q["explanation"],
            q["source_chunk_id"],
            q["source_quote"],
            _now(),
            SOURCE_VALIDATION,
        ),
    )
    qid = cur.lastrowid
    seal = conn.execute(
        f"select {LIVE_PROOF} from question q join chunk c on c.id=q.source_chunk_id where q.id=?",
        (qid,),
    ).fetchone()
    if not seal or not seal[0]:
        conn.execute("delete from question where id=?", (qid,))
        return None
    conn.execute(
        "insert into setting(key,value_json) values (?,?)", (f"{PROOF_PREFIX}{qid}", json.dumps(seal[0]))
    )
    return qid


def gate_view(conn: sqlite3.Connection, session_id: int) -> dict:
    status = conn.execute("select status from study_session where id=?", (session_id,)).fetchone()
    open_gate = status is not None and status["status"] == "gate"
    legacy_saved = bool(open_gate and saved_unchecked_attempts(conn, session_id))
    if legacy_saved:
        # Retain only prior answers in the response: no ungraded legacy keys are offered.
        predicate = "answered"
    elif open_gate:
        predicate = f"q.status='active' and ({SOURCE_CHECKED})"
    else:
        predicate = f"q.status='active' and ({SOURCE_CHECKED})"
    cols = (
        "q.id, 'Saved historical answer' as stem, '[]' as options_json, q.source, q.style, q.source_chunk_id"
        if legacy_saved
        else "q.*"
    )
    rows = conn.execute(
        f"select {cols}, g.interleaved, g.position, c.page as cpage, c.ordinal as cord, "
        "exists(select 1 from attempt a where a.question_id = g.question_id and a.session_id = g.session_id) "
        "as answered from gate_question g "
        "join question q on q.id = g.question_id left join chunk c on c.id = q.source_chunk_id "
        f"where g.session_id = ? and ({predicate}) order by g.position, q.id",
        (session_id,),
    ).fetchall()
    members = scored_set(conn, session_id)
    if open_gate and not legacy_saved:
        allowed = set(members.current)
        rows = [row for row in rows if row["id"] in allowed]
    raw_meta = _setting(conn, f"gate_meta:{session_id}")
    meta = raw_meta if isinstance(raw_meta, dict) else {}
    supplement = meta.get("supplement_target")
    if type(supplement) is not int:
        supplement = None
    questions = [
        {
            "id": r["id"],
            "stem": r["stem"],
            "options": json.loads(r["options_json"]),
            "style": r["style"],
            "source": r["source"],
            "interleaved": bool(r["interleaved"]),
            "chunk_id": r["source_chunk_id"],
            "page": r["cpage"],
            "ordinal": r["cord"],
        }
        for r in rows
    ]
    changed = open_gate and not legacy_saved and not members.intact and bool(members.frozen or questions)
    short = len(questions) < MIN_Q and not members.full
    return {
        "session_id": session_id,
        "composition_version": meta.get("composition_version")
        if meta.get("composition_version") == "current-source-v2"
        else None,
        "mix": {
            "scored": len(questions),
            "due_target": supplement,
            "application_target": application_target(len(members.frozen or ())),
        }
        if open_gate and supplement is not None
        else None,
        "questions": questions,
        "answered_question_ids": [r["id"] for r in rows if r["answered"]],
        "discarded": meta["discarded"] if type(meta.get("discarded")) is int else 0,
        "fallback_used": meta.get("fallback_used") is True,
        "reported_removed": int(members.intact and members.reported is not None),
        "short_range": short if open_gate else meta.get("short_range") is True,
        "practice_only_reason": (
            "legacy_saved_attempts"
            if legacy_saved
            else "changed_evidence"
            if changed
            else "insufficient_questions"
            if open_gate and questions and short
            else None
        ),
    }


def build_gate(conn: sqlite3.Connection, session_id: int, today: date | None = None) -> dict:
    with transaction(conn):
        return _build_gate(conn, session_id, today)


def _build_gate(conn: sqlite3.Connection, session_id: int, today: date | None) -> dict:
    session = conn.execute("select * from study_session where id = ?", (session_id,)).fetchone()
    if session is None:
        raise KeyError(session_id)
    # A prepared checked set remains immutable even after questions are reported.
    # An unchecked old set with saved attempts is archived practice, never rebuilt.
    prepared = conn.execute(
        "select 1 from gate_question g join question q on q.id=g.question_id "
        "where g.session_id=? and q.source_validation=? limit 1",
        (session_id, SOURCE_VALIDATION),
    ).fetchone()
    if prepared or frozen_membership(conn, session_id) or saved_unchecked_attempts(conn, session_id):
        return gate_view(conn, session_id)
    if session["status"] != "gate":
        if conn.execute("select 1 from gate_result where session_id=?", (session_id,)).fetchone():
            return gate_view(conn, session_id)
        raise SessionConflict(session_id, "The recall gate opens after the end bookmark is set.")

    chunks = range_chunks(conn, session)
    if not chunks:
        raise GateError("This range has no readable text to build questions from.")
    raw_penalty = _setting(conn, "gate_penalty")
    penalty = raw_penalty if isinstance(raw_penalty, dict) else {}
    from_date = penalty.get("from_date")
    due = bool(penalty) and (today or date.today()).isoformat() >= (
        from_date if isinstance(from_date, str) else "9999-12-31"
    )
    multiplier = penalty.get("multiplier")
    multiplier = multiplier if due and type(multiplier) is int else 1
    n = target_count(len(chunks), multiplier)

    # Current-source quota and scoring cannot be filled by older cards.
    # Optional FSRS due supplements have a separate review authority.
    fill = recall_questions(chunks, n, set(), seed=session_id)
    newly_proven = [qid for q in fill if (qid := _store(conn, q)) is not None]
    if not newly_proven:
        raise GateError("Jarvis could not build source-text questions. Try a longer reading range.")

    position = 0
    ids = []
    for qid in newly_proven:
        conn.execute(
            "insert into gate_question(session_id,question_id,position,interleaved) values (?,?,?,0)",
            (session_id, qid, position),
        )
        ids.append(qid)
        position += 1

    if due and position >= MIN_Q:
        conn.execute("delete from setting where key = 'gate_penalty'")

    meta = {
        "discarded": 0,
        "fallback_used": True,
        "short_range": position < MIN_Q,
        "source_checked_question_ids": ids,
        "composition_version": "current-source-v2",
        "supplement_target": due_target(position),
        "source_checked_fingerprints": {str(qid): read_proof(conn, qid) for qid in ids},
    }
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json = excluded.value_json",
        (f"gate_meta:{session_id}", json.dumps(meta)),
    )
    return gate_view(conn, session_id)


def report_question(conn: sqlite3.Connection, question_id: int, reason: str) -> str | None:
    """Retire a question for good. Returns what that means for the open gate it is in, if any."""
    with transaction(conn):
        if conn.execute("select 1 from question where id = ?", (question_id,)).fetchone() is None:
            raise KeyError(question_id)
        gate = conn.execute(
            "select s.id from gate_question g join study_session s on s.id=g.session_id "
            "where g.question_id=? and s.status='gate'",
            (question_id,),
        ).fetchone()
        if gate:
            leave_out_reported(conn, gate["id"], question_id)
        conn.execute("update question set status = 'reported' where id = ?", (question_id,))
        conn.execute(
            "insert into question_report(question_id, reason, created_at) values (?,?,?)",
            (question_id, reason[:500], _now()),
        )
        if gate is None:
            return None
        return "rescored" if scored_set(conn, gate["id"]).intact else "practice_only"
