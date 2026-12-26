"""Answering, scoring and the consequences of a recall gate (specs/gate-scoring.feature)."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta

from jarvis.db.migrate import transaction
from jarvis.gate.evidence import (
    SOURCE_CHECKED,
    SOURCE_TEXT_RESULT,
    frozen_fingerprints,
    matches_frozen_proof,
    saved_unchecked_attempts,
    scored_set,
)
from jarvis.review.fsrs_service import create_or_lapse_card, subject_for_session
from jarvis.study.sessions import SessionConflict

PASS_PERCENT = 70
PENALTY_MULTIPLIER = 2


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _gate_question(conn: sqlite3.Connection, session_id: int, question_id: int) -> sqlite3.Row:
    row = conn.execute(
        "select q.id, q.source_chunk_id, cast(q.answer_index as integer) as answer_index, "
        "cast(q.explanation as blob) as explanation, cast(q.source_quote as blob) as source_quote, "
        f"c.page as cpage, c.ordinal as cord, ({SOURCE_CHECKED}) as checked from gate_question g "
        "join question q on q.id = g.question_id left join chunk c on c.id = q.source_chunk_id "
        "where g.session_id = ? and g.question_id = ? and q.status = 'active'",
        (session_id, question_id),
    ).fetchone()
    if row is None:
        raise KeyError(question_id)
    return row


def _reveal(q: sqlite3.Row, attempt: sqlite3.Row) -> dict:
    return {
        "question_id": q["id"],
        "correct": bool(attempt["correct"]),
        "chosen_index": attempt["chosen_index"],
        "answer_index": q["answer_index"],
        "explanation": (q["explanation"] or b"").decode("utf-8"),
        "source_quote": (q["source_quote"] or b"").decode("utf-8"),
        "chunk_id": q["source_chunk_id"],
        "page": q["cpage"],
        "ordinal": q["cord"],
    }


def _require_session(conn: sqlite3.Connection, session_id: int) -> sqlite3.Row:
    row = conn.execute("select * from study_session where id = ?", (session_id,)).fetchone()
    if row is None:
        raise KeyError(session_id)
    return row


def answer_question(
    conn: sqlite3.Connection,
    session_id: int,
    question_id: int,
    chosen_index: int,
    confidence: str,
    time_ms: int | None,
) -> dict:
    with transaction(conn):
        return _answer_question(conn, session_id, question_id, chosen_index, confidence, time_ms)


def _answer_question(
    conn: sqlite3.Connection,
    session_id: int,
    question_id: int,
    chosen_index: int,
    confidence: str,
    time_ms: int | None,
) -> dict:
    session = _require_session(conn, session_id)
    q = _gate_question(conn, session_id, question_id)
    existing = conn.execute(
        "select * from attempt where session_id = ? and question_id = ?", (session_id, question_id)
    ).fetchone()
    if (
        not q["checked"]
        or not matches_frozen_proof(conn, session_id, question_id)
        or saved_unchecked_attempts(conn, session_id)
    ):
        raise SessionConflict(session_id, "The question no longer matches its saved source proof.")
    if existing:
        return _reveal(q, existing)
    if session["status"] != "gate":
        raise SessionConflict(session_id, "The recall gate is no longer open.")
    conn.execute(
        "insert into attempt(question_id,session_id,chosen_index,correct,confidence,time_ms,answered_at) "
        "values (?,?,?,?,?,?,?)",
        (
            question_id,
            session_id,
            chosen_index,
            int(chosen_index == q["answer_index"]),
            confidence,
            time_ms,
            _now(),
        ),
    )
    attempt = conn.execute(
        "select * from attempt where session_id = ? and question_id = ?", (session_id, question_id)
    ).fetchone()
    return _reveal(q, attempt)


def restudy_items(conn: sqlite3.Connection, session_id: int) -> list[dict]:
    """Resolve each missed question against its own surviving source chunk."""
    rows = conn.execute(
        "select c.id as chunk_id, c.document_id, d.title as book, q.source_quote as quote, c.page, c.ordinal "
        "from attempt a join question q on q.id = a.question_id join chunk c on c.id = q.source_chunk_id "
        "join document d on d.id = c.document_id "
        f"where a.session_id=? and a.correct=0 and q.status='active' and ({SOURCE_CHECKED}) "
        "order by c.page, c.ordinal, c.document_id, a.id",
        (session_id,),
    ).fetchall()
    out: list[dict] = []
    seen: set[int] = set()
    for r in rows:
        if r["chunk_id"] in seen:
            continue
        seen.add(r["chunk_id"])
        out.append(dict(r))
    return out


def _saved_answer(conn: sqlite3.Connection, session_id: int, question_id: int | None) -> int | None:
    """1 or 0 for a saved right or wrong answer, None when it was not answered."""
    row = conn.execute(
        "select correct from attempt where session_id=? and question_id=?", (session_id, question_id)
    ).fetchone()
    return row["correct"] if row else None


def _reaches_pass_mark(correct: int, total: int) -> bool:
    return total > 0 and correct * 100 >= PASS_PERCENT * total


def _score_note(conn: sqlite3.Connection, r: sqlite3.Row) -> str | None:
    if r["evidence_status"] != SOURCE_TEXT_RESULT or r["skipped"]:
        return None
    if scored_set(conn, r["session_id"]).reported is None:
        return None
    # Only a wrong answer that was already shown can hold back a score that reaches the pass mark.
    held_back = not r["passed"] and _reaches_pass_mark(r["correct"], r["total"])
    return "reported_answer_still_counts" if held_back else "reported_left_out"


def _result_view(conn: sqlite3.Connection, session_id: int) -> dict:
    r = conn.execute("select * from gate_result where session_id = ?", (session_id,)).fetchone()
    tags = conn.execute(
        "select n.id, n.title from link l join syllabus_node n on n.id = l.dst_id "
        "where l.src_type='session' and l.src_id=? and l.dst_type='node' and l.kind='tag'",
        (str(session_id),),
    ).fetchall()
    source_checked = r["evidence_status"] == SOURCE_TEXT_RESULT
    proof_status = (
        ("content_bound" if frozen_fingerprints(conn, session_id) else "prior_source_check")
        if source_checked
        else None
    )
    return {
        "session_id": session_id,
        "total": r["total"],
        "correct": r["correct"],
        "retention_pct": r["retention_pct"],
        "passed": bool(r["passed"]),
        "skipped": bool(r["skipped"]),
        "xp": r["xp"],
        "pass_mark": PASS_PERCENT,
        "evidence_status": r["evidence_status"],
        "source_proof_status": proof_status,
        "score_note": _score_note(conn, r),
        "restudy": []
        if r["passed"]
        or r["skipped"]
        or proof_status == "prior_source_check"
        or r["evidence_status"] in ("practice_legacy", "practice_invalidated", "legacy_unchecked")
        else restudy_items(conn, session_id),
        "nodes": [dict(t) for t in tags] if r["passed"] else [],
    }


def finish_gate(conn: sqlite3.Connection, session_id: int) -> dict:
    # Final result, closed session and any new FSRS cards are one award.
    # A failed card write leaves answers saved and the finish retryable.
    with transaction(conn):
        return _finish_gate(conn, session_id)


def _finish_gate(conn: sqlite3.Connection, session_id: int) -> dict:
    session = _require_session(conn, session_id)
    if conn.execute("select 1 from gate_result where session_id = ?", (session_id,)).fetchone():
        return _result_view(conn, session_id)
    if session["status"] != "gate":
        raise SessionConflict(session_id, "There is no open recall gate for this session.")
    if saved_unchecked_attempts(conn, session_id):
        # Preserve the exact older attempts and source IDs. No replay, corrected
        # keys, regrade, review cards, or new XP/coverage for opaque prior evidence.
        saved = conn.execute("select count(*) from attempt where session_id=?", (session_id,)).fetchone()[0]
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) values (?,?,0,0,0,0,0,?,'practice_legacy')",
            (session_id, saved, _now()),
        )
        conn.execute("update study_session set status='done' where id=?", (session_id,))
        return _result_view(conn, session_id)
    members = scored_set(conn, session_id)
    checked = members.current
    total = len(checked)
    markers = ",".join("?" for _ in checked)
    answered = (
        conn.execute(
            "select count(*), coalesce(sum(correct),0) from attempt "
            f"where session_id=? and question_id in ({markers})",
            (session_id, *checked),
        ).fetchone()
        if checked
        else (0, 0)
    )
    if total == 0 and members.frozen is None:
        raise SessionConflict(session_id, "There is no open recall gate for this session.")
    if answered[0] < total:
        raise SessionConflict(session_id, f"{total - answered[0]} unanswered question(s) remain.")
    correct = answered[1]
    full = members.full
    passed = full and _reaches_pass_mark(correct, total)
    if passed and (saved := _saved_answer(conn, session_id, members.reported)) is not None:
        # The key of this question was already shown, so reporting it cannot turn a fail into a pass.
        passed = _reaches_pass_mark(correct + saved, total + 1)
    xp = round(session["focused_seconds"] / 60 * correct / total) if passed else 0
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values (?,?,?,?,?,0,?,?,?)",
        (
            session_id,
            total,
            correct,
            round(100 * correct / total) if total else 0,
            int(passed),
            xp,
            _now(),
            SOURCE_TEXT_RESULT if full else "practice_short" if members.intact else "practice_invalidated",
        ),
    )
    conn.execute("update study_session set status = 'done' where id = ?", (session_id,))
    if full:
        subject = subject_for_session(conn, session_id)
        for w in conn.execute(
            "select a.question_id from attempt a join gate_question g on g.question_id=a.question_id "
            "and g.session_id=a.session_id join question q on q.id=a.question_id "
            "left join chunk c on c.id=q.source_chunk_id where a.session_id=? and a.correct=0 "
            f"and q.status='active' and ({SOURCE_CHECKED})",
            (session_id,),
        ).fetchall():
            create_or_lapse_card(conn, w["question_id"], subject)
    return _result_view(conn, session_id)


def skip_gate(
    conn: sqlite3.Connection, session_id: int, today: date | None = None, penalty: bool = True
) -> dict:
    # Result, closed session and penalty are one award, like finish_gate: a
    # failed write must leave the gate open and the skip retryable.
    with transaction(conn):
        return _skip_gate(conn, session_id, today, penalty)


def _skip_gate(conn: sqlite3.Connection, session_id: int, today: date | None, penalty: bool) -> dict:
    session = _require_session(conn, session_id)
    if session["status"] != "gate":
        raise SessionConflict(session_id, "This session has no open recall gate to skip.")
    members = scored_set(conn, session_id)
    total = len(members.current)
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values (?,?,0,0,0,1,0,?,'not_scored')",
        (session_id, total, _now()),
    )
    conn.execute("update study_session set status = 'skipped' where id = ?", (session_id,))
    # A full checked gate retains the emergency skip policy. The public
    # penalty flag cannot turn a full gate into an unbuilt or practice gate.
    if members.full and not saved_unchecked_attempts(conn, session_id):
        due = {
            "multiplier": PENALTY_MULTIPLIER,
            "from_date": ((today or date.today()) + timedelta(days=1)).isoformat(),
        }
        conn.execute(
            "insert into setting(key,value_json) values ('gate_penalty',?) "
            "on conflict(key) do update set value_json = excluded.value_json",
            (json.dumps(due),),
        )
    return _result_view(conn, session_id)


def awaiting_gate_session_id(conn: sqlite3.Connection) -> int | None:
    row = conn.execute(
        "select id from study_session where status = 'gate' order by id desc limit 1"
    ).fetchone()
    return row["id"] if row else None
