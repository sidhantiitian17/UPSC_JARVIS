"""One-question local drill, with persisted and bounded 2/5/2 windows."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta

from jarvis.db.migrate import transaction
from jarvis.pyq import practice
from jarvis.pyq.service import PyqError, reported

ANALYSIS = timedelta(minutes=5)
NOTES = timedelta(minutes=2)


def _row(conn: sqlite3.Connection, did: str) -> sqlite3.Row:
    drill = conn.execute("select * from pyq_practice_drill where attempt_id=?", (did,)).fetchone()
    if drill is None:
        raise KeyError(did)
    return drill


def _view(conn: sqlite3.Connection, did: str, *, resumed: bool = True) -> dict:
    attempt = practice._attempt(conn, did)
    if reported(conn, attempt["pyq_id"]):
        raise PyqError("This question was reported and cannot be drilled until fixed.")
    drill = _row(conn, did)
    stage = drill["stage"]
    until = None
    if stage == "solve":
        until = attempt["expires_at"]
    elif stage == "analysis":
        until = (datetime.fromisoformat(drill["analysis_started_at"]) + ANALYSIS).isoformat()
    elif stage == "notes":
        until = (datetime.fromisoformat(drill["notes_started_at"]) + NOTES).isoformat()
    return {
        "drill_id": did,
        "stage": stage,
        "stage_until": until,
        "attempt": practice._start_receipt(attempt, resumed=resumed),
        "verdict": practice._result(attempt) if attempt["outcome"] is not None else None,
        "note": drill["note"],
    }


def _sync_locked(conn: sqlite3.Connection, did: str, at: datetime, *, early_notes: bool = False) -> None:
    drill = _row(conn, did)
    if drill["stage"] == "done":
        return

    attempt = practice._attempt(conn, did)
    solve_until = datetime.fromisoformat(attempt["expires_at"])
    if attempt["outcome"] is None and at >= solve_until:
        practice._finish_locked(conn, did, None, at)
        attempt = practice._attempt(conn, did)
    if attempt["outcome"] is None:
        if early_notes:
            raise PyqError("Finish the solve stage before taking notes.")
        return

    analysis_start = (
        datetime.fromisoformat(drill["analysis_started_at"])
        if drill["analysis_started_at"]
        else min(datetime.fromisoformat(attempt["finished_at"]), solve_until)
    )
    analysis_until = analysis_start + ANALYSIS
    notes_start = datetime.fromisoformat(drill["notes_started_at"]) if drill["notes_started_at"] else None
    if notes_start is None and (early_notes or at >= analysis_until):
        notes_start = min(at, analysis_until)
    if notes_start is None:
        stage = "analysis"
    elif at >= notes_start + NOTES:
        stage = "done"
    else:
        stage = "notes"

    conn.execute(
        "update pyq_practice_drill set stage=?, analysis_started_at=?, notes_started_at=? where attempt_id=?",
        (stage, analysis_start.isoformat(), notes_start.isoformat() if notes_start else None, did),
    )


def start(conn: sqlite3.Connection, qid: str) -> dict:
    with transaction(conn):
        pending = conn.execute(
            "select d.attempt_id from pyq_practice_drill d join pyq_practice_attempt a on a.id=d.attempt_id "
            "where a.pyq_id=? and d.stage!='done' order by a.started_at desc, a.id desc limit 1",
            (qid,),
        ).fetchone()
        if pending is not None:
            did = pending["attempt_id"]
            _sync_locked(conn, did, datetime.now(UTC))
            return _view(conn, did)
        attempt = practice._start_locked(conn, qid)
        did = attempt["attempt_id"]
        conn.execute("insert into pyq_practice_drill(attempt_id) values (?)", (did,))
        _sync_locked(conn, did, datetime.now(UTC))
        return _view(conn, did, resumed=attempt["resumed"])


def sync(conn: sqlite3.Connection, did: str, early_notes: bool) -> dict:
    with transaction(conn):
        _sync_locked(conn, did, datetime.now(UTC), early_notes=early_notes)
        return _view(conn, did)


def save_note(conn: sqlite3.Connection, did: str, note: str) -> dict:
    note = note.strip()
    # Commit the clock transition even if it closes an unsaved notes window.
    with transaction(conn):
        _sync_locked(conn, did, datetime.now(UTC))
        row = _row(conn, did)
        if row["stage"] == "notes":
            conn.execute("update pyq_practice_drill set stage='done', note=? where attempt_id=?", (note, did))
            return _view(conn, did)
        if row["stage"] == "done" and row["note"] == note:
            return _view(conn, did)
    raise PyqError("Notes can only be saved during the notes stage.")
