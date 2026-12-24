"""Deterministic, ephemeral recall prompts from one exact PDF passage."""

from __future__ import annotations

import sqlite3
import unicodedata
from collections.abc import Iterator

from pydantic import BaseModel

from jarvis.library import annotations

_MAX_CARDS = 3
_MIN_LETTERS = 6
_MAX_LETTERS = 24
_COMMON_WORDS = frozenset({"because", "however", "within", "through", "should", "another"})


class StudyCard(BaseModel):
    before: str
    answer: str
    after: str


class StudyCards(BaseModel):
    document_id: int
    chunk_id: int
    page: int
    ordinal: int
    source_digest: str
    cards: list[StudyCard]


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


def preview(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> StudyCards:
    source = annotations.preview(conn, doc_id, chunk_id)
    return StudyCards(
        document_id=doc_id,
        chunk_id=chunk_id,
        page=source["page"],
        ordinal=source["ordinal"],
        source_digest=source["source_digest"],
        cards=_cards(source["quote"]),
    )
