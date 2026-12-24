"""Deterministic, ephemeral recall prompts from one exact PDF passage."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import unicodedata
from collections.abc import Iterator

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.gate.evidence import SOURCE_CHECKED
from jarvis.gate.fallback import cloze_questions
from jarvis.gate.generate import _store
from jarvis.library import annotations
from jarvis.review.fsrs_service import enroll_source_card
from jarvis.syllabus.active_ontology import authority_write

_MAX_CARDS = 3
_MIN_LETTERS = 6
_MAX_LETTERS = 24
_COMMON_WORDS = frozenset({"because", "however", "within", "through", "should", "another"})


class StudyCard(BaseModel):
    before: str
    answer: str
    after: str


class SchedulableCard(BaseModel):
    preview_id: str
    stem: str
    options: list[str]
    answer_index: int
    source_quote: str


class SaveStudyCard(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    preview_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: StrictBool


class SavedStudyCard(BaseModel):
    card_id: int
    question_id: int


class StudyCards(BaseModel):
    document_id: int
    chunk_id: int
    page: int
    ordinal: int
    source_digest: str
    cards: list[StudyCard]
    schedulable: list[SchedulableCard]


def _word_spans(text: str) -> Iterator[tuple[int, int]]:
    # Keep vowel marks with their letters and reject fragments adjacent to joiners.
    start = 0
    for index, char in enumerate(text + " "):
        if unicodedata.category(char)[0] not in "LMN" and char not in "_\u200c\u200d'’-":
            if start < index:
                yield start, index
            start = index + 1


def _normal(text: str) -> str:
    return unicodedata.normalize("NFC", text.casefold())


def _cards(quote: str) -> list[StudyCard]:
    candidates = []
    for start, end in _word_spans(quote):
        answer = quote[start:end]
        if not answer[0].isalpha() or any(unicodedata.category(c)[0] not in "LM" for c in answer):
            continue
        letters = sum(c.isalpha() for c in answer)
        if not _MIN_LETTERS <= letters <= _MAX_LETTERS or (start == 0 and answer[0].isupper()):
            continue
        normalized = _normal(answer)
        before, after = quote[:start], quote[end:]
        if (
            normalized not in _COMMON_WORDS
            and normalized not in _normal(before)
            and normalized not in _normal(after)
        ):
            candidates.append((letters, start, StudyCard(before=before, answer=answer, after=after)))
    return [card for _, _, card in sorted(candidates, key=lambda item: (-item[0], item[1]))[:_MAX_CARDS]]


def _candidates(source: dict) -> list[dict]:
    candidates = cloze_questions(
        [{"id": source["chunk_id"], "text": source["quote"]}],
        _MAX_CARDS,
        set(),
        int(source["source_digest"][:16], 16),
    )
    for candidate in candidates:
        raw = json.dumps([source["source_digest"], candidate], ensure_ascii=False, sort_keys=True)
        candidate["preview_id"] = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return candidates


def preview(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> StudyCards:
    source = annotations.preview(conn, doc_id, chunk_id)
    return StudyCards(
        document_id=doc_id,
        chunk_id=chunk_id,
        page=source["page"],
        ordinal=source["ordinal"],
        source_digest=source["source_digest"],
        cards=_cards(source["quote"]),
        schedulable=[SchedulableCard(**candidate) for candidate in _candidates(source)],
    )


def save(conn: sqlite3.Connection, doc_id: int, chunk_id: int, body: SaveStudyCard) -> SavedStudyCard:
    if body.confirmed is not True:
        raise ValueError("Explicit confirmation is required.")
    with authority_write(conn):
        source = annotations.preview(conn, doc_id, chunk_id)
        if source["source_digest"] != body.source_digest:
            raise annotations.AnnotationConflict("The selected paragraph changed. Review it again.")
        selected = next((q for q in _candidates(source) if q["preview_id"] == body.preview_id), None)
        if selected is None:
            raise annotations.AnnotationConflict("The selected cloze changed. Review it again.")
        return enroll_checked_candidate(conn, doc_id, chunk_id, body.source_digest, selected)


def equivalent_questions(conn: sqlite3.Connection, chunk_id: int, candidate: dict) -> list[sqlite3.Row]:
    return conn.execute(
        "select q.id,q.status,q.options_json,q.answer_index,q.explanation,p.value_json as edition "
        "from question q join chunk c on c.id=q.source_chunk_id "
        "left join setting p on p.key='manual_recall_source:'||q.id "
        "where q.source_chunk_id=? and q.stem=? and q.source_quote=? "
        f"and ({SOURCE_CHECKED}) order by q.id",
        (chunk_id, candidate["stem"], candidate["source_quote"]),
    ).fetchall()


def source_binding_identity(doc_id: int, chunk_id: int, source_digest: str) -> str:
    return json.dumps({"document_id": doc_id, "chunk_id": chunk_id, "source_digest": source_digest})


def enroll_checked_candidate(
    conn: sqlite3.Connection, doc_id: int, chunk_id: int, source_digest: str, selected: dict
) -> SavedStudyCard:
    """Caller owns an immediate transaction and exact verified passage/candidate proof."""
    if not conn.in_transaction:
        raise RuntimeError("Source card enrollment requires a transaction.")
    rows = equivalent_questions(conn, chunk_id, selected)
    identity = source_binding_identity(doc_id, chunk_id, source_digest)
    qid = None
    for row in rows:
        if row["edition"] not in (None, identity):
            continue
        if row["status"] != "active":
            raise annotations.AnnotationConflict("An equivalent cloze is no longer active.")
        if (
            json.loads(row["options_json"]) != selected["options"]
            or row["answer_index"] != selected["answer_index"]
        ):
            raise annotations.AnnotationConflict("An equivalent cloze already exists with different choices.")
        qid = row["id"]
        break
    if qid is None:
        qid = _store(conn, selected)
    if qid is None:
        raise annotations.AnnotationConflict("The cloze proof could not be confirmed.")
    conn.execute(
        "insert or ignore into setting(key,value_json) values (?,?)",
        (f"manual_recall_source:{qid}", identity),
    )
    return SavedStudyCard(question_id=qid, card_id=enroll_source_card(conn, qid))
