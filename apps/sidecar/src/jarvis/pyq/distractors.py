"""Private owner reasons for options in one exact answered question revision."""

from __future__ import annotations

import json
import sqlite3

from jarvis.db.migrate import transaction
from jarvis.pyq.practice import current_scored_receipt_question
from jarvis.pyq.provenance import CHOICES, PROMPT_FIELDS, owner_answer, question_revision
from jarvis.pyq.service import PyqError, get_question


class NoteConflict(PyqError):
    pass


def _context(conn: sqlite3.Connection, aid: str) -> tuple[dict, str]:
    qid = current_scored_receipt_question(conn, aid)
    q = get_question(conn, qid)
    row = conn.execute("select prompt_json from pyq_practice_attempt where id=?", (aid,)).fetchone()
    prompt = json.loads(row[0])
    if any(prompt.get(k) != q[k] for k in (*PROMPT_FIELDS, "source_url", "source_sha256")):
        raise PyqError("This receipt no longer matches the exact question.")
    if len(q["options"]) != 4 or not all(isinstance(o, str) and o.strip() for o in q["options"]):
        raise PyqError("Four readable options are required.")
    return q, question_revision(q)


def get(conn: sqlite3.Connection, aid: str) -> dict:
    q, revision = _context(conn, aid)
    row = conn.execute(
        "select notes_json,version from pyq_distractor_notes where pyq_id=? and revision=?",
        (q["id"], revision),
    ).fetchone()
    notes = json.loads(row["notes_json"]) if row else {}
    return {
        "revision": revision,
        "version": row["version"] if row else 0,
        "options": [
            {"choice": choice, "text": text, "note": notes.get(choice, "")}
            for choice, text in zip(CHOICES, q["options"], strict=True)
            if choice != owner_answer(q)
        ],
    }


def save(
    conn: sqlite3.Connection, aid: str, revision: str, version: int, notes: dict[str, str], confirmed: bool
) -> dict:
    if not confirmed:
        raise PyqError("Confirm that these are your own private notes.")
    with transaction(conn):
        current = get(conn, aid)
        if current["revision"] != revision or current["version"] != version:
            raise NoteConflict("Notes changed. Reload before saving.")
        allowed = {r["choice"] for r in current["options"]}
        if not set(notes) <= allowed:
            raise PyqError("Write reasons only for the three current distractors.")
        if any(not isinstance(note, str) or len(note) > 1000 for note in notes.values()):
            raise PyqError("Use up to 1000 characters per distractor.")
        normalized = {choice: note.strip() for choice, note in notes.items() if note.strip()}
        existing = {r["choice"]: r["note"] for r in current["options"] if r["note"]}
        if normalized == existing:
            return current
        qid = current_scored_receipt_question(conn, aid)
        conn.execute(
            "insert into pyq_distractor_notes(pyq_id,revision,attempt_id,notes_json,version) "
            "values(?,?,?,?,?) "
            "on conflict(pyq_id,revision) do update set notes_json=excluded.notes_json,"
            "version=excluded.version",
            (qid, revision, aid, json.dumps(normalized, ensure_ascii=False), version + 1),
        )
        return get(conn, aid)
