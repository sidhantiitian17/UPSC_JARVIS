"""Preview and explicitly enroll bounded clozes from one checked completed session."""

from __future__ import annotations

import hashlib
import json
import sqlite3

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.gate.fallback import _answer_span, _cue_in_remaining_text, _sentences, cloze_questions
from jarvis.library import annotations, study_cards
from jarvis.study.session_range import RangeUnavailable, verify_done_range
from jarvis.syllabus.active_ontology import authority_write

MIN_CARDS = 3
MAX_CARDS = 10
MAX_CANDIDATES = 64


class SessionFlashcard(study_cards.SchedulableCard):
    chunk_id: int
    page: int
    ordinal: int
    already_enrolled: bool


class SessionFlashcards(BaseModel):
    session_id: int
    document_id: int
    range_digest: str
    first_page: int
    last_page: int
    cards: list[SessionFlashcard]


class SaveSessionFlashcard(BaseModel):
    model_config = ConfigDict(extra="forbid")
    range_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    preview_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: StrictBool


def _term_pool(rows: list[dict]) -> set[str]:
    pool = set()
    for _, sentence in _sentences(rows):
        if match := _answer_span(sentence):
            span, kind = match
            if not _cue_in_remaining_text(sentence, span, kind):
                pool.add(span.group())
    return pool


def _proposals(conn: sqlite3.Connection, session_id: int) -> tuple[SessionFlashcards, dict]:
    record, rows, digest = verify_done_range(conn, session_id)
    by_id = {row["id"]: row for row in rows}
    options_from_range = _term_pool(rows)
    cards = []
    authority = {}
    # The same local seed as the ordinary gate intentionally encourages reuse,
    # including cases where a source checked gate question is already enrolled.
    generated = cloze_questions(rows, MAX_CANDIDATES, set(), seed=session_id)
    for candidate in generated:
        row = by_id[candidate["source_chunk_id"]]
        source = annotations.verified_identity(row)
        identity = study_cards.source_binding_identity(row["document_id"], row["id"], source["source_digest"])
        # If an exact source-proven equivalent exists, preview its *actual*
        # choices only when they all come from this verified range. Otherwise
        # do not propose an incompatible duplicate or guess new choices.
        existing = [
            item
            for item in study_cards.equivalent_questions(conn, row["id"], candidate)
            if item["edition"] in (None, identity)
        ]
        enrolled = False
        if existing:
            prior = existing[0]
            if prior["status"] != "active":
                continue
            options = json.loads(prior["options_json"])
            if not set(options) <= options_from_range:
                continue
            candidate = {
                **candidate,
                "options": options,
                "answer_index": prior["answer_index"],
                "explanation": prior["explanation"],
            }
            saved_card = conn.execute(
                "select suspended from card where question_id=?", (prior["id"],)
            ).fetchone()
            if saved_card is not None and saved_card["suspended"]:
                continue
            enrolled = saved_card is not None
        raw = json.dumps([digest, source["source_digest"], candidate], ensure_ascii=True, sort_keys=True)
        preview_id = hashlib.sha256(raw.encode()).hexdigest()
        authority[preview_id] = (row["id"], source["source_digest"], candidate)
        cards.append(
            SessionFlashcard(
                preview_id=preview_id,
                stem=candidate["stem"],
                options=candidate["options"],
                answer_index=candidate["answer_index"],
                source_quote=candidate["source_quote"],
                chunk_id=row["id"],
                page=row["page"],
                ordinal=row["ordinal"],
                already_enrolled=enrolled,
            )
        )
        if len(cards) >= MAX_CARDS:
            break
    if len(cards) < MIN_CARDS:
        raise RangeUnavailable("Fewer than three distinct source-proven clozes are available for this range.")
    return SessionFlashcards(
        session_id=session_id,
        document_id=record["document_id"],
        range_digest=digest,
        first_page=rows[0]["page"],
        last_page=rows[-1]["page"],
        cards=cards,
    ), authority


def preview(conn: sqlite3.Connection, session_id: int) -> SessionFlashcards:
    return _proposals(conn, session_id)[0]


def save(conn: sqlite3.Connection, session_id: int, body: SaveSessionFlashcard) -> study_cards.SavedStudyCard:
    if body.confirmed is not True:
        raise ValueError("Explicit owner confirmation is required for this card.")
    with authority_write(conn):
        proposed, authority = _proposals(conn, session_id)
        if proposed.range_digest != body.range_digest or body.preview_id not in authority:
            raise RangeUnavailable("Reading range or selected cloze changed. Review the current batch again.")
        chunk_id, digest, candidate = authority[body.preview_id]
        return study_cards.enroll_checked_candidate(conn, proposed.document_id, chunk_id, digest, candidate)
