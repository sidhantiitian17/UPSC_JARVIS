"""Bind the exact copied review question back to its current owner-confirmed PYQ."""

from __future__ import annotations

import json
import sqlite3

from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision, review_note
from jarvis.pyq.service import get_question


class ReviewBindingError(ValueError):
    """This review card no longer represents its recorded source."""


def bound_source(conn: sqlite3.Connection, question_id: int) -> dict | None:
    row = conn.execute(
        "select q.pyq_id, q.stem, q.options_json, q.answer_index, p.revision "
        "from question q join pyq_practice_review p on p.question_id=q.id and p.pyq_id=q.pyq_id "
        "where q.id=? and q.source='pyq' and q.status='active' and p.retired=0",
        (question_id,),
    ).fetchone()
    if row is None:
        return None
    try:
        original = get_question(conn, row["pyq_id"])
        options = json.loads(row["options_json"])
    except (KeyError, ValueError, TypeError):
        return None
    answer = owner_answer(original)
    revision = question_revision(original)
    if (
        answer is None
        or revision != row["revision"]
        or not original["stem"].strip()
        or not isinstance(options, list)
        or len(options) != len(CHOICES)
        or not all(isinstance(o, str) and o.strip() for o in options)
        or original["stem"] != row["stem"]
        or original["options"] != options
        or CHOICES.index(answer) != row["answer_index"]
    ):
        return None
    return {
        "question_id": original["id"],
        "revision": revision,
        "year": original["year"],
        "paper": original["paper"],
        "number": original["number"],
        "page": original["page"],
        "source_url": original["source_url"],
        "source_sha256": original["source_sha256"],
        "review_note": review_note(original) + _owner_notes(conn, original, revision, answer),
    }


def _owner_notes(conn: sqlite3.Connection, q: dict, revision: str, answer: str) -> str:
    """Saved owner distractor reasons for this exact revision, read live.

    Nothing is copied onto the card, so editing or deleting the notes changes
    what Review shows; an AI draft can never appear here because it is not saved.
    """
    try:
        row = conn.execute(
            "select notes_json from pyq_distractor_notes where pyq_id=? and revision=?",
            (q["id"], revision),
        ).fetchone()
        notes = json.loads(row["notes_json"]) if row else {}
    except (sqlite3.Error, ValueError, TypeError):
        return ""
    if not isinstance(notes, dict):
        return ""
    lines = [
        f"({choice}) {notes[choice].strip()}"
        for choice in CHOICES
        if choice != answer and isinstance(notes.get(choice), str) and notes[choice].strip()
    ]
    if not lines:
        return ""
    return "\nYour own distractor notes: " + " ".join(lines)


def require_bound_source(conn: sqlite3.Connection, question_id: int) -> dict:
    out = bound_source(conn, question_id)
    if out is None:
        raise ReviewBindingError(
            "This review card no longer matches its original PYQ. Start a fresh practice attempt."
        )
    return out
