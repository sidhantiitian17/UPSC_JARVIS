"""Per-book local lexical candidates with exact edition/span verification; no model answer."""

from __future__ import annotations

import re
import sqlite3
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.library import annotations

Identity = Annotated[int, Field(strict=True, ge=1, le=2**63 - 1)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class CompareBooks(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    document_ids: list[Identity] = Field(min_length=2, max_length=4)
    query: str = Field(min_length=1, max_length=200)

    @field_validator("document_ids")
    @classmethod
    def unique(cls, ids: list[int]) -> list[int]:
        if len(set(ids)) != len(ids):
            raise ValueError("Select distinct books.")
        return ids

    @field_validator("query")
    @classmethod
    def has_terms(cls, query: str) -> str:
        if not 1 <= len(_terms(query)) <= 16:
            raise ValueError("Enter between 1 and 16 distinct search terms.")
        return query


class PassageRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: Identity
    chunk_id: Identity
    source_digest: Digest


class ComparedPassage(PassageRef):
    book_sha256: Digest
    page: int
    ordinal: int
    char_start: int
    char_end: int
    quote: str


class BookCandidate(BaseModel):
    document_id: int
    title: str | None
    status: Literal["candidate", "no-match", "no-text", "missing", "unverified"]
    passage: ComparedPassage | None = None


class ComparisonOut(BaseModel):
    query: str
    sources: list[BookCandidate]


def _terms(query: str) -> list[str]:
    return list(dict.fromkeys(re.findall(r"\w+", query, flags=re.UNICODE)))


def _candidate(conn: sqlite3.Connection, doc_id: int, fts: str) -> BookCandidate:
    doc = conn.execute("select title,scanned from document where id=?", (doc_id,)).fetchone()
    if doc is None:
        return BookCandidate(document_id=doc_id, title=None, status="missing")
    title = doc["title"]
    if doc["scanned"]:
        return BookCandidate(document_id=doc_id, title=title, status="no-text")
    match = conn.execute(
        "select c.id from chunk_fts f join chunk c on c.id=f.rowid "
        "where chunk_fts match ? and c.document_id=? order by bm25(chunk_fts),c.id limit 1",
        (fts, doc_id),
    ).fetchone()
    if match is None:
        return BookCandidate(document_id=doc_id, title=title, status="no-match")
    try:
        checked = ComparedPassage.model_validate(annotations.preview(conn, doc_id, match["id"]))
    except (KeyError, annotations.AnnotationConflict):
        return BookCandidate(document_id=doc_id, title=title, status="unverified")
    return BookCandidate(document_id=doc_id, title=title, status="candidate", passage=checked)


def compare(conn: sqlite3.Connection, request: CompareBooks) -> ComparisonOut:
    # The query is a union of literal token matches, not raw FTS syntax.
    fts = " OR ".join(f'"{term}"' for term in _terms(request.query))
    return ComparisonOut(
        query=request.query,
        sources=[_candidate(conn, doc_id, fts) for doc_id in request.document_ids],
    )


def recheck(conn: sqlite3.Connection, ref: PassageRef) -> ComparedPassage:
    current = ComparedPassage.model_validate(annotations.preview(conn, ref.document_id, ref.chunk_id))
    if current.source_digest != ref.source_digest:
        raise annotations.AnnotationConflict("The selected paragraph changed. Run the comparison again.")
    return current
