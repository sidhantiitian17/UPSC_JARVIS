"""Private, owner-confirmed citations separate from Mains answers and judgement."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter

from jarvis.db.migrate import transaction
from jarvis.library.extract import MAX_CHUNK_CHARS
from jarvis.library.service import search as search_library
from jarvis.library.source_proof import verify_exact_chunks

_PREFIX = "mains_answer_evidence_v1:"
_MAX = 4


class EvidenceConflict(ValueError):
    """The submitted attempt or selected local source changed."""


class EvidenceInputError(ValueError):
    """An expected owner confirmation or allowable record is missing."""


class EvidencePointer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    chunk_id: int = Field(strict=True, ge=1, le=2**63 - 1)
    document_id: int = Field(strict=True, ge=1, le=2**63 - 1)
    document_title: str = Field(min_length=1, max_length=512)
    document_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    page: int = Field(strict=True, ge=1)
    char_start: int = Field(strict=True, ge=0)
    char_end: int = Field(strict=True, ge=1)


class EvidenceSelection(EvidencePointer):
    excerpt: str = Field(min_length=1, max_length=MAX_CHUNK_CHARS)


class EvidenceAttach(EvidenceSelection):
    confirm: bool = Field(strict=True)


class EvidenceQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200)]


Judgement = Literal["supports", "contradicts", "needs-checking"]


class EvidenceReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    review_revision: int = Field(ge=0, lt=2**63 - 1)
    judgement: Judgement
    note: str = Field(max_length=300)
    confirm: bool


class _StoredEvidence(EvidenceSelection):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    review_revision: int = Field(default=0, ge=0, lt=2**63)
    judgement: Judgement | None = None
    note: str = Field(default="", max_length=300)


EditionStatus = Literal["needs-check", "verified-local-edition", "unresolved"]


class MainsEvidenceOut(EvidencePointer):
    id: str
    edition_status: EditionStatus
    excerpt: str | None
    review_revision: int
    judgement: Judgement | None
    note: str | None


_STORE = TypeAdapter(Annotated[list[_StoredEvidence], Field(max_length=_MAX)])


def _key(attempt_id: int) -> str:
    return f"{_PREFIX}{attempt_id}"


def _records(conn: sqlite3.Connection, attempt_id: int) -> list[_StoredEvidence]:
    row = conn.execute("select value_json from setting where key=?", (_key(attempt_id),)).fetchone()
    return _STORE.validate_json(row[0]) if row is not None else []


def count_citations(conn: sqlite3.Connection) -> int:
    return conn.execute(
        "select coalesce(sum(case when json_valid(value_json) then json_array_length(value_json) "
        "else 0 end),0) from setting where key glob ?",
        (f"{_PREFIX}*",),
    ).fetchone()[0]


def clear_attempt(conn: sqlite3.Connection, attempt_id: int) -> None:
    conn.execute("delete from setting where key=?", (_key(attempt_id),))


def clear_all(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (f"{_PREFIX}*",))


def _save(conn: sqlite3.Connection, attempt_id: int, records: list[_StoredEvidence]) -> None:
    if not records:
        clear_attempt(conn, attempt_id)
        return
    conn.execute(
        "insert into setting(key,value_json) values(?,?) on conflict(key) "
        "do update set value_json=excluded.value_json",
        (_key(attempt_id), _STORE.dump_json(records).decode()),
    )


def snapshot(conn: sqlite3.Connection, chunk_id: int) -> dict | None:
    row = conn.execute(
        "select c.id,c.document_id,c.page,c.char_start,c.char_end,c.text,d.title,d.path, "
        "d.sha256,d.kind,d.scanned "
        "from chunk c join document d on d.id=c.document_id where c.id=?",
        (chunk_id,),
    ).fetchone()
    return dict(row) if row is not None else None


def _selection(row: dict) -> EvidenceSelection:
    return EvidenceSelection(
        chunk_id=row["id"],
        document_id=row["document_id"],
        document_title=row["title"],
        document_sha256=row["sha256"],
        page=row["page"],
        char_start=row["char_start"],
        char_end=row["char_end"],
        excerpt=row["text"],
    )


def _same(row: dict | None, expected: EvidenceSelection) -> bool:
    return row is not None and _selection(row).model_dump() == expected.model_dump(
        include=set(EvidenceSelection.model_fields)
    )


def candidates(conn: sqlite3.Connection, q: str) -> list[EvidenceSelection]:
    rows = [snapshot(conn, hit["id"]) for hit in search_library(conn, q, limit=8)]
    return [
        _selection(row) for row in rows if row is not None and row["kind"] == "pdf" and not row["scanned"]
    ]


def _out(saved: _StoredEvidence, status: EditionStatus) -> MainsEvidenceOut:
    return MainsEvidenceOut(
        **saved.model_dump(exclude={"excerpt", "judgement", "note"}),
        judgement=saved.judgement if status == "verified-local-edition" else None,
        note=saved.note if status == "verified-local-edition" else None,
        edition_status=status,
        excerpt=saved.excerpt if status == "verified-local-edition" else None,
    )


def list_citations(conn: sqlite3.Connection, attempt_id: int) -> list[MainsEvidenceOut]:
    return [
        _out(item, "needs-check" if _same(snapshot(conn, item.chunk_id), item) else "unresolved")
        for item in _records(conn, attempt_id)
    ]


def attach_snapshot(conn: sqlite3.Connection, attempt_id: int, body: EvidenceAttach) -> dict:
    if not body.confirm:
        raise EvidenceInputError("Confirm this exact local passage before attaching it.")
    row = snapshot(conn, body.chunk_id)
    if row is None or not _same(row, body):
        raise EvidenceConflict("That selected passage changed. Search the Library again.")
    saved = _records(conn, attempt_id)
    if not any(_same(row, item) for item in saved) and len(saved) >= _MAX:
        raise EvidenceInputError(f"Attach at most {_MAX} exact passages to one answer.")
    return row


def attach_verified(
    conn: sqlite3.Connection, attempt_id: int, body: EvidenceAttach, original: dict
) -> MainsEvidenceOut:
    with transaction(conn):
        if original != attach_snapshot(conn, attempt_id, body):
            raise EvidenceConflict("That selected passage changed while being verified.")
        saved = _records(conn, attempt_id)
        existing = next((item for item in saved if _same(original, item)), None)
        if existing is not None:
            return _out(existing, "verified-local-edition")
        item = _StoredEvidence(**_selection(original).model_dump(), id=uuid4().hex)
        _save(conn, attempt_id, [*saved, item])
        return _out(item, "verified-local-edition")


def receipt(
    conn: sqlite3.Connection, attempt_id: int, citation_id: str
) -> tuple[_StoredEvidence, dict | None]:
    item = next((item for item in _records(conn, attempt_id) if item.id == citation_id), None)
    if item is None:
        raise KeyError(citation_id)
    row = snapshot(conn, item.chunk_id)
    return item, row if _same(row, item) else None


def verify(row: dict) -> bool:
    return verify_exact_chunks([row])


def verified_out(item: _StoredEvidence, verified: bool) -> MainsEvidenceOut:
    return _out(item, "verified-local-edition" if verified else "unresolved")


def remove(conn: sqlite3.Connection, attempt_id: int, citation_id: str) -> None:
    with transaction(conn):
        saved = _records(conn, attempt_id)
        remaining = [item for item in saved if item.id != citation_id]
        if len(remaining) == len(saved):
            raise KeyError(citation_id)
        _save(conn, attempt_id, remaining)


def review_snapshot(
    conn: sqlite3.Connection, attempt_id: int, citation_id: str, body: EvidenceReview
) -> tuple[_StoredEvidence, dict]:
    if not body.confirm:
        raise EvidenceInputError("Confirm your manual assessment of this exact cited passage.")
    item, row = receipt(conn, attempt_id, citation_id)
    if item.review_revision != body.review_revision:
        raise EvidenceConflict("The citation assessment changed. Check the cited edition again.")
    if row is None:
        raise EvidenceConflict("The cited edition could not be resolved.")
    return item, row


def review_verified(
    conn: sqlite3.Connection,
    attempt_id: int,
    citation_id: str,
    body: EvidenceReview,
    original: tuple[_StoredEvidence, dict],
) -> MainsEvidenceOut:
    with transaction(conn):
        item, row = review_snapshot(conn, attempt_id, citation_id, body)
        if original != (item, row):
            raise EvidenceConflict("The citation changed while being verified.")
        updated = item.model_copy(
            update={
                "review_revision": item.review_revision + 1,
                "judgement": body.judgement,
                "note": body.note,
            }
        )
        _save(
            conn,
            attempt_id,
            [updated if saved.id == item.id else saved for saved in _records(conn, attempt_id)],
        )
        return _out(updated, "verified-local-edition")
