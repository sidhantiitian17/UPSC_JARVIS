"""Explicit private progression across three distinct ordinary local practice receipts."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.library.service import LibraryError, get_document
from jarvis.library.source_proof import verify_exact_chunks
from jarvis.pyq import practice, sources
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import PyqError, get_question, reported

DELAYS = (0, 24, 48, 72)


def _clock(at: datetime | None) -> datetime:
    value = at or datetime.now(UTC)
    if value.tzinfo is None or value.utcoffset() is None:
        raise PyqError("A timezone-aware clock is required.")
    return value.astimezone(UTC)


def _digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _plan(conn: sqlite3.Connection, plan_id: str) -> sqlite3.Row:
    row = conn.execute("select * from pyq_three_pass where id=?", (plan_id,)).fetchone()
    if row is None:
        raise KeyError(plan_id)
    return row


def _fresh_receipt(conn: sqlite3.Connection, aid: str, qid: str, now: datetime) -> sqlite3.Row:
    if practice.current_scored_receipt_question(conn, aid) != qid:
        raise PyqError("The receipt belongs to a different question.")
    row = practice._attempt(conn, aid)
    if datetime.fromisoformat(row["finished_at"]) > now:
        raise PyqError("The local clock is behind the completed receipt.")
    return row


def _source_fingerprint(conn: sqlite3.Connection, chunk_id: int) -> tuple[dict, str]:
    chunk = conn.execute("select * from chunk where id=?", (chunk_id,)).fetchone()
    if chunk is None:
        raise PyqError("The chosen source is no longer in the library.")
    doc = get_document(conn, chunk["document_id"])
    if doc is None:
        raise PyqError("The chosen source is no longer in the library.")
    exact_row = {**dict(chunk), **{key: doc[key] for key in ("path", "sha256", "kind", "scanned")}}
    if not verify_exact_chunks([exact_row]):
        raise PyqError("The exact indexed span cannot be verified against its PDF edition.")
    proof = {
        "chunk_id": chunk["id"],
        "document_id": chunk["document_id"],
        "page": chunk["page"],
        "char_start": chunk["char_start"],
        "char_end": chunk["char_end"],
        "quote": chunk["text"],
        "book_sha256": doc["sha256"],
    }
    return proof, _digest(proof)


def _stage(conn: sqlite3.Connection, row: sqlite3.Row, now: datetime) -> str:
    qid = row["pyq_id"]
    if reported(conn, qid):
        return "invalidated"
    if row["invalidated"] or question_revision(get_question(conn, qid)) != row["revision"]:
        return "invalidated"
    if now < datetime.fromisoformat(row["updated_at"]):
        return "clock_blocked"
    try:
        _fresh_receipt(conn, row["baseline_attempt_id"], qid, now)
    except PyqError:
        return "invalidated"
    if row["source_chunk_id"] is None:
        return "baseline"
    try:
        if _source_fingerprint(conn, row["source_chunk_id"])[1] != row["source_digest"]:
            return "source_unavailable"
    except (LibraryError, PyqError):
        return "source_unavailable"
    for column, prefix, waiting in (
        ("second_attempt_id", "second", "source_confirmed"),
        ("third_attempt_id", "third", "trap_confirmed"),
    ):
        if prefix == "third":
            if row["analysis_confirmed_at"] is None:
                return "second_complete"
            cues = practice.wording_cues(conn, row["second_attempt_id"])
            if (
                cues["rule_version"] != row["analysis_rule_version"]
                or _digest(cues) != row["analysis_digest"]
            ):
                return "analysis_unavailable"
        aid = row[column]
        if aid is None:
            return waiting
        attempt = practice._attempt(conn, aid)
        if attempt["pyq_id"] != qid or attempt["revision"] != row["revision"]:
            return "invalidated"
        if now < datetime.fromisoformat(attempt["started_at"]):
            return "clock_blocked"
        if attempt["outcome"] is None:
            return prefix + "_open"
        if attempt["finished_at"] and now < datetime.fromisoformat(attempt["finished_at"]):
            return "clock_blocked"
        try:
            _fresh_receipt(conn, aid, qid, now)
        except PyqError:
            return prefix + "_failed"
    return "complete"


def _view(conn: sqlite3.Connection, row: sqlite3.Row, now: datetime) -> dict:
    return {
        "plan_id": row["id"],
        "question_id": row["pyq_id"],
        "version": row["version"],
        "stage": _stage(conn, row, now),
        "baseline_attempt_id": row["baseline_attempt_id"],
        "second_attempt_id": row["second_attempt_id"],
        "third_attempt_id": row["third_attempt_id"],
        "source_chunk_id": row["source_chunk_id"],
        "second_not_before": row["second_not_before"],
        "third_not_before": row["third_not_before"],
        "analysis_note": row["analysis_note"],
    }


def get(conn: sqlite3.Connection, qid: str, *, at: datetime | None = None) -> dict | None:
    with transaction(conn):
        row = conn.execute("select * from pyq_three_pass where pyq_id=?", (qid,)).fetchone()
        return _view(conn, row, _clock(at)) if row else None


def enroll(conn: sqlite3.Connection, baseline: str, *, at: datetime | None = None) -> dict:
    now = _clock(at)
    with transaction(conn):
        qid = practice.current_scored_receipt_question(conn, baseline)
        _fresh_receipt(conn, baseline, qid, now)
        existing = conn.execute("select * from pyq_three_pass where pyq_id=?", (qid,)).fetchone()
        if existing:
            if existing["baseline_attempt_id"] == baseline and _stage(conn, existing, now) != "invalidated":
                return _view(conn, existing, now)
            raise PyqError("A plan already exists. Explicitly reset it before enrolling again.")
        pid = str(uuid4())
        conn.execute(
            "insert into pyq_three_pass(id,pyq_id,revision,baseline_attempt_id,updated_at) values(?,?,?,?,?)",
            (pid, qid, question_revision(get_question(conn, qid)), baseline, now.isoformat()),
        )
        return _view(conn, _plan(conn, pid), now)


def _guard(conn: sqlite3.Connection, pid: str, version: int, now: datetime, allowed: set[str]) -> sqlite3.Row:
    row = _plan(conn, pid)
    if type(version) is not int or version != row["version"]:
        raise PyqError("The plan version changed. Refresh before continuing.")
    stage = _stage(conn, row, now)
    if stage not in allowed:
        raise PyqError(f"The current plan stage ({stage}) cannot perform this action.")
    return row


def _delay(hours: int, now: datetime) -> str:
    if type(hours) is not int or hours not in DELAYS:
        raise PyqError("Choose an explicit delay of 0, 24, 48 or 72 hours.")
    return (now + timedelta(hours=hours)).isoformat()


def confirm_source(
    conn: sqlite3.Connection,
    pid: str,
    version: int,
    selected: dict,
    delay: int,
    *,
    at: datetime | None = None,
) -> dict:
    now = _clock(at)
    with transaction(conn):
        row = _guard(conn, pid, version, now, {"baseline"})
        not_before = _delay(delay, now)
        qid = row["pyq_id"]
        if type(selected.get("chunk_id")) is not int:
            raise PyqError("Choose an exact source candidate.")
        matched = sources.matches(conn, qid)
        if not any(
            p["chunk_id"] == selected.get("chunk_id") for p in matched["saved"] + matched["suggestions"]
        ):
            raise PyqError("Choose an existing current source candidate.")
        proof, digest = _source_fingerprint(conn, selected["chunk_id"])
        if any(
            proof.get(key) != selected.get(key)
            for key in ("book_sha256", "quote", "page", "char_start", "char_end")
        ):
            raise PyqError("The source candidate changed. Re-open it before confirming.")
        conn.execute(
            "update pyq_three_pass set source_chunk_id=?,source_digest=?,source_confirmed_at=?,"
            "second_not_before=?,updated_at=?,version=version+1 where id=?",
            (proof["chunk_id"], digest, now.isoformat(), not_before, now.isoformat(), pid),
        )
        return _view(conn, _plan(conn, pid), now)


def open_pass(
    conn: sqlite3.Connection,
    pid: str,
    version: int,
    number: int,
    *,
    retry_failed: bool = False,
    at: datetime | None = None,
) -> dict:
    now = _clock(at)
    if type(number) is not int or number not in (2, 3):
        raise PyqError("Choose pass 2 or pass 3.")
    prefix = "second" if number == 2 else "third"
    waiting = "source_confirmed" if number == 2 else "trap_confirmed"
    with transaction(conn):
        row = _guard(conn, pid, version, now, {waiting, prefix + "_open", prefix + "_failed"})
        stage = _stage(conn, row, now)
        if stage == prefix + "_open":
            return {
                "plan": _view(conn, row, now),
                "attempt": practice._start_receipt(
                    practice._attempt(conn, row[prefix + "_attempt_id"]), resumed=True
                ),
            }
        if stage == prefix + "_failed" and retry_failed is not True:
            raise PyqError("Explicitly choose to retry the failed pass.")
        if now < datetime.fromisoformat(row[prefix + "_not_before"]):
            raise PyqError("The chosen not-before time has not arrived.")
        if conn.execute(
            "select 1 from pyq_practice_attempt where pyq_id=? and outcome is null", (row["pyq_id"],)
        ).fetchone():
            raise PyqError("Finish the unrelated open practice before starting this pass.")
        attempt = practice._start_locked(conn, row["pyq_id"], at=now)
        conn.execute(
            f"update pyq_three_pass set {prefix}_attempt_id=?,updated_at=?,version=version+1 where id=?",
            (attempt["attempt_id"], now.isoformat(), pid),
        )
        return {"plan": _view(conn, _plan(conn, pid), now), "attempt": attempt}


def confirm_analysis(
    conn: sqlite3.Connection,
    pid: str,
    version: int,
    second: str,
    note: str,
    delay: int,
    *,
    at: datetime | None = None,
) -> dict:
    now = _clock(at)
    with transaction(conn):
        row = _guard(conn, pid, version, now, {"second_complete"})
        if row["second_attempt_id"] != second:
            raise PyqError("Review the exact second attempt before confirming your analysis.")
        if not note.strip() or len(note) > 1000:
            raise PyqError("Enter your own analysis note (1 to 1000 characters).")
        not_before = _delay(delay, now)
        cues = practice.wording_cues(conn, second)
        conn.execute(
            "update pyq_three_pass set analysis_note=?,analysis_digest=?,analysis_rule_version=?,"
            "analysis_confirmed_at=?,third_not_before=?,updated_at=?,version=version+1 where id=?",
            (
                note.strip(),
                _digest(cues),
                cues["rule_version"],
                now.isoformat(),
                not_before,
                now.isoformat(),
                pid,
            ),
        )
        return _view(conn, _plan(conn, pid), now)


def reset(conn: sqlite3.Connection, pid: str, version: int) -> None:
    with transaction(conn):
        row = _plan(conn, pid)
        if type(version) is not int or row["version"] != version:
            raise PyqError("The plan version changed. Refresh before resetting.")
        conn.execute("delete from pyq_three_pass where id=?", (pid,))
