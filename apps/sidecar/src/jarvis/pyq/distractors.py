"""Private owner reasons for options in one exact answered question revision.

M6.9 remainder: browse/search saved owner reasons, enrol them in FSRS Review
on explicit request, and ask for an ephemeral AI draft. The draft is
unverified, is never labelled verified, and is never persisted raw: it is
requested with the LLM cache off and returned only in that one response.
Only reasons the owner typed and confirmed are ever saved or enrolled.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from jarvis.db.migrate import transaction
from jarvis.llm.client import AIUnavailable
from jarvis.llm.types import Message
from jarvis.pyq.practice import current_scored_receipt_question, review_question
from jarvis.pyq.provenance import CHOICES, PROMPT_FIELDS, owner_answer, question_revision
from jarvis.pyq.service import PyqError, get_question
from jarvis.pyq.trends import subject_of_node
from jarvis.review.fsrs_service import enroll_pyq_card

if TYPE_CHECKING:
    from jarvis.state import AppState

DRAFT_TASK = "distractor_draft"
DRAFT_LABEL = "Unverified AI draft — not saved. Check it against your book, then write your own reason."
_BROWSE_LIMIT = 100


class NoteConflict(PyqError):
    pass


def _context(conn: sqlite3.Connection, aid: str) -> tuple[dict, str]:
    qid = current_scored_receipt_question(conn, aid)
    q = get_question(conn, qid)
    row = conn.execute("select prompt_json from pyq_practice_attempt where id=?", (aid,)).fetchone()
    if row is None:
        raise PyqError("This receipt is no longer available.")
    try:
        prompt = json.loads(row[0])
    except (ValueError, TypeError):
        raise PyqError("This receipt is unreadable.") from None
    if not isinstance(prompt, dict):
        raise PyqError("This receipt is unreadable.")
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
    try:
        notes = json.loads(row["notes_json"]) if row else {}
    except (ValueError, TypeError):
        raise PyqError("Saved notes are unreadable.") from None
    if not isinstance(notes, dict) or not all(isinstance(v, str) for v in notes.values()):
        raise PyqError("Saved notes are unreadable.")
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


def browse(conn: sqlite3.Connection, query: str = "", limit: int = 50) -> dict:
    """Saved owner reasons on still-current revisions only, newest paper first.

    Search matches the owner's words, the stem or an option text. Reasons on a
    changed revision stay hidden rather than being shown against new options,
    and AI drafts cannot appear here because they are never saved.
    """
    needle = " ".join(query.split()).casefold()
    entries = []
    rows = conn.execute(
        "select n.pyq_id, n.revision, n.notes_json, n.version from pyq_distractor_notes n "
        "join pyq p on p.id = n.pyq_id where n.notes_json != '{}' "
        "order by p.year desc, p.phase, p.paper, p.number, n.pyq_id"
    ).fetchall()
    for row in rows:
        try:
            q = get_question(conn, row["pyq_id"])
            notes = json.loads(row["notes_json"])
        except (KeyError, ValueError, TypeError):
            continue
        if question_revision(q) != row["revision"] or owner_answer(q) is None:
            continue
        if len(q["options"]) != 4 or not isinstance(notes, dict):
            continue
        options = [
            {"choice": choice, "text": text, "note": notes[choice]}
            for choice, text in zip(CHOICES, q["options"], strict=True)
            if choice != owner_answer(q) and isinstance(notes.get(choice), str) and notes[choice].strip()
        ]
        if not options:
            continue
        haystack = " ".join(
            [q["stem"], *(o["text"] for o in options), *(o["note"] for o in options)]
        ).casefold()
        if needle and needle not in haystack:
            continue
        entries.append(
            {
                "question_id": q["id"],
                "revision": row["revision"],
                "version": row["version"],
                "year": q["year"],
                "phase": q["phase"],
                "paper": q["paper"],
                "number": q["number"],
                "stem": q["stem"],
                "options": options,
            }
        )
        if len(entries) >= max(1, min(limit, _BROWSE_LIMIT)):
            break
    return {"entries": entries}


def enroll(conn: sqlite3.Connection, aid: str, revision: str, version: int, confirmed: bool) -> dict:
    """Enrol saved owner reasons in FSRS Review, once, with no invented rating."""
    if not confirmed:
        raise PyqError("Confirm that you want these saved notes in Review.")
    with transaction(conn):
        current = get(conn, aid)
        if current["revision"] != revision or current["version"] != version:
            raise NoteConflict("Notes changed. Reload before enrolling.")
        if not any(option["note"] for option in current["options"]):
            raise PyqError("Save your own reason first, then add it to Review.")
        q, _revision = _context(conn, aid)
        at = datetime.now(UTC)
        question_id = review_question(conn, q, revision, at)
        existing = conn.execute("select id from card where question_id=?", (question_id,)).fetchone()
        tag = next((t["node_id"] for t in q["tags"] if t["status"] == "accepted"), None)
        subject = subject_of_node(conn, tag) if tag else None
        try:
            card_id = enroll_pyq_card(conn, question_id, subject[0] if subject else None, at)
        except ValueError as error:
            raise PyqError(str(error)) from error
        due = conn.execute("select due from card where id=?", (card_id,)).fetchone()["due"]
        return {
            "card_id": card_id,
            "due": due,
            "already_enrolled": existing is not None,
            "revision": revision,
            "version": version,
        }


def _draft_schema(choices: list[str]) -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["notes"],
        "properties": {
            "notes": {
                "type": "object",
                "additionalProperties": False,
                "required": choices,
                "properties": {
                    choice: {"type": "string", "minLength": 1, "maxLength": 1000} for choice in choices
                },
            }
        },
    }


def draft(state: AppState, aid: str, confirmed: bool) -> dict:
    """One ephemeral, unverified AI draft. Do not hold `state.lock`.

    The reply exists only in this return value: the LLM cache is disabled, no
    queue is used, and nothing is written to notes, cards or any other table.
    The owner still has to write and confirm their own reason to save anything.
    """
    if not confirmed:
        raise PyqError("Confirm that you want an unverified AI draft.")
    with state.lock:
        q, revision = _context(state.conn, aid)
    answer = owner_answer(q)
    distractors = [
        (choice, text) for choice, text in zip(CHOICES, q["options"], strict=True) if choice != answer
    ]
    base = {
        "revision": revision,
        "verified": False,
        "saved": False,
        "label": DRAFT_LABEL,
        "model": None,
        "notice": None,
        "options": [{"choice": choice, "text": text, "draft": ""} for choice, text in distractors],
    }
    given = "\n".join(
        [
            f"Question: {q['stem']}",
            *(f"({choice}) {text}" for choice, text in zip(CHOICES, q["options"], strict=True)),
            f"The owner's confirmed correct option is ({answer}).",
            "Draft one short reason per wrong option "
            + ", ".join(f"({choice})" for choice, _text in distractors)
            + ": why it is wrong or what trap it sets.",
        ]
    )
    try:
        reply = state.study_llm(
            DRAFT_TASK,
            [
                Message(
                    "system",
                    "You draft study notes for one UPSC aspirant. Use only the question and "
                    "options given; do not invent facts, dates or sources. If a reason is "
                    "uncertain, say to check the book. Never claim anything is verified.",
                ),
                Message("user", given),
            ],
            json_schema=_draft_schema([choice for choice, _text in distractors]),
            prompt_version="v1",
            context_pack=False,
            cache_enabled=False,
        )
    except AIUnavailable as error:
        return {**base, "notice": error.message}
    with state.lock:
        # A receipt or question that changed while the model wrote gets no draft.
        try:
            _q, current_revision = _context(state.conn, aid)
        except PyqError:
            current_revision = None
    if current_revision != revision:
        return {**base, "notice": "The question changed while drafting, so the draft was dropped."}
    notes = reply.data.get("notes") if isinstance(reply.data, dict) else None
    if not isinstance(notes, dict) or set(notes) != {choice for choice, _t in distractors}:
        return {**base, "notice": "The AI draft did not match the three distractors, so it is not shown."}
    cleaned = {}
    for choice, _text in distractors:
        text = notes[choice]
        if not isinstance(text, str) or not text.strip() or len(text) > 1000:
            return {**base, "notice": "The AI draft was unusable, so it is not shown."}
        cleaned[choice] = " ".join(text.split())
    return {
        **base,
        "model": reply.reported_model or reply.model,
        "options": [
            {"choice": choice, "text": text, "draft": cleaned[choice]} for choice, text in distractors
        ],
    }
