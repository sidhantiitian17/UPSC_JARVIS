"""Owner-curated local value bank (M7.10): metadata catalogue, tags, owner attestation.

Nothing is seeded and nothing is labelled owner-attested unless the owner explicitly
attests the exact saved passage; saving labels alone never attests a fact or attribution.
"""

from __future__ import annotations

import re
import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest, Identity, PassageRef
from jarvis.syllabus.active_ontology import authority_write

MAX_BANK = 256
MAX_VERSION = 2**63 - 2
Category = Literal["judgment", "report", "committee", "quote", "stat"]
Attestation = Literal["unattested", "owner-attested"]
MAX_TAGS = 8
_TAG = re.compile(r"^[a-z0-9][a-z0-9 -]{0,39}$")


def normalize_tag(value: str) -> str:
    tag = " ".join(value.strip().lower().split())
    if not _TAG.match(tag):
        raise ValueError("Tags use lowercase letters, digits, spaces and hyphens (max 40).")
    return tag


EntryId = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Version = Annotated[int, Field(strict=True, ge=1, le=MAX_VERSION)]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Select(Closed):
    document_id: Identity
    chunk_id: Identity


class Note(Closed):
    category: Category
    owner_note: str = Field(min_length=1, max_length=1000)
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)

    @field_validator("tags")
    @classmethod
    def readable_tags(cls, value: list[str]) -> list[str]:
        return sorted({normalize_tag(tag) for tag in value})

    @field_validator("owner_note")
    @classmethod
    def readable(cls, value: str) -> str:
        if not value.strip() or any(ord(char) < 32 and char not in "\n\t" for char in value):
            raise ValueError("Provide a readable private note.")
        value.encode("utf-8", errors="strict")
        return value


class Create(Note, PassageRef):
    confirmed: bool


class Remove(Closed):
    version: Version
    confirmed: bool


class Use(Remove):
    source_digest: Digest


class Edit(Use, Note):
    pass


class Attest(Closed):
    # Distinct from save-confirmation: True means the owner personally checked the
    # fact/attribution against the exact passage; False withdraws attestation.
    version: Version
    source_digest: Digest
    attested: bool


class Inventory(BaseModel):
    id: EntryId
    category: Category
    document_id: Identity
    document_title: str
    page: int
    version: Version
    tags: list[str] = Field(default_factory=list)
    attestation: Attestation = "unattested"
    status: Literal["needs-check"] = "needs-check"


class Reviewed(BaseModel):
    id: EntryId
    category: Category
    owner_note: str
    version: Version
    document_title: str
    passage: ComparedPassage
    tags: list[str] = Field(default_factory=list)
    attestation: Attestation = "unattested"
    attested_at: str | None = None
    # Exact local edition only; fact/attribution standing is `attestation` above.
    status: Literal["verified-local-edition"] = "verified-local-edition"


def _require_confirmation(value: bool) -> None:
    if value is not True:
        raise ValueError("Explicit owner confirmation required.")


def _tags(conn: sqlite3.Connection, entry_id: str) -> list[str]:
    return [
        row[0]
        for row in conn.execute(
            "select tag from mains_value_addition_tag where entry_id=? order by tag", (entry_id,)
        )
    ]


def _attestation(row: dict) -> Attestation:
    if row.get("attested_at") and row.get("attested_source_digest") == row.get("source_digest"):
        return "owner-attested"
    return "unattested"


def inventory(
    conn: sqlite3.Connection,
    q: str = "",
    category: Category | None = None,
    tag: str = "",
    attestation: Attestation | None = None,
) -> list[Inventory]:
    """Metadata-only catalogue search: category, document title and tags.

    The private owner note and passage text are never searched or returned here.
    """
    clauses: list[str] = []
    params: list[object] = []
    if category is not None:
        clauses.append("v.category=?")
        params.append(category)
    if tag:
        clauses.append("exists (select 1 from mains_value_addition_tag t where t.entry_id=v.id and t.tag=?)")
        params.append(normalize_tag(tag))
    if attestation is not None:
        attested = "v.attested_at is not null and v.attested_source_digest=v.source_digest"
        clauses.append(f"({attested})" if attestation == "owner-attested" else f"not ({attested})")
    if q.strip():
        needle = "%" + q.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        clauses.append(
            "(lower(v.category) like ? escape '\\' or lower(d.title) like ? escape '\\' "
            "or exists (select 1 from mains_value_addition_tag t where t.entry_id=v.id "
            "and t.tag like ? escape '\\'))"
        )
        params += [needle, needle, needle]
    where = (" where " + " and ".join(clauses)) if clauses else ""
    rows = conn.execute(
        "select v.id,v.category,v.version,v.source_digest,v.attested_at,v.attested_source_digest,"
        "d.id as document_id,d.title as document_title,c.page "
        "from mains_value_addition v join chunk c on c.id=v.chunk_id join document d on d.id=c.document_id"
        + where
        + " order by v.updated_at desc,v.id limit ?",
        (*params, MAX_BANK + 1),
    ).fetchall()
    if len(rows) > MAX_BANK:
        raise Conflict("Value bank exceeds the supported local inventory.")
    return [
        Inventory(
            id=row["id"],
            category=row["category"],
            document_id=row["document_id"],
            document_title=row["document_title"],
            page=row["page"],
            version=row["version"],
            tags=_tags(conn, row["id"]),
            attestation=_attestation(dict(row)),
        )
        for row in rows
    ]


def preview(conn: sqlite3.Connection, body: Select) -> ComparedPassage:
    return ComparedPassage.model_validate(annotations.preview(conn, body.document_id, body.chunk_id))


def _row(conn: sqlite3.Connection, entry_id: str) -> dict:
    row = conn.execute(
        "select v.*,c.document_id,d.title as document_title from mains_value_addition v "
        "join chunk c on c.id=v.chunk_id join document d on d.id=c.document_id where v.id=?",
        (entry_id,),
    ).fetchone()
    if row is None:
        raise KeyError(entry_id)
    return dict(row)


def _exact(conn: sqlite3.Connection, row: dict) -> ComparedPassage:
    passage = preview(conn, Select(document_id=row["document_id"], chunk_id=row["chunk_id"]))
    if passage.source_digest != row["source_digest"]:
        raise Conflict("The saved passage is no longer the exact local edition.")
    return passage


def _reviewed(conn: sqlite3.Connection, row: dict) -> Reviewed:
    passage = _exact(conn, row)
    private_note = Note.model_validate({"category": row["category"], "owner_note": row["owner_note"]})
    attestation = _attestation(row)
    return Reviewed(
        id=row["id"],
        category=private_note.category,
        owner_note=private_note.owner_note,
        version=row["version"],
        document_title=row["document_title"],
        passage=passage,
        tags=_tags(conn, row["id"]),
        attestation=attestation,
        attested_at=row.get("attested_at") if attestation == "owner-attested" else None,
    )


def review(conn: sqlite3.Connection, entry_id: str) -> Reviewed:
    return _reviewed(conn, _row(conn, entry_id))


def create(conn: sqlite3.Connection, body: Create) -> Reviewed:
    _require_confirmation(body.confirmed)
    with authority_write(conn):
        source = preview(conn, Select(document_id=body.document_id, chunk_id=body.chunk_id))
        if source.source_digest != body.source_digest:
            raise Conflict("Selected paragraph changed; preview again.")
        if conn.execute("select count(*) from mains_value_addition").fetchone()[0] >= MAX_BANK:
            raise Conflict("Value bank full; remove an entry first.")
        if conn.execute(
            "select 1 from mains_value_addition where chunk_id=? and category=?",
            (body.chunk_id, body.category),
        ).fetchone():
            raise Conflict("This paragraph already has an entry in that category.")
        identifier = uuid4().hex
        now = datetime.now(UTC).isoformat()
        conn.execute(
            "insert into mains_value_addition(id,chunk_id,source_digest,category,owner_note,"
            "created_at,updated_at) "
            "values (?,?,?,?,?,?,?)",
            (identifier, body.chunk_id, body.source_digest, body.category, body.owner_note, now, now),
        )
        conn.executemany(
            "insert into mains_value_addition_tag(entry_id,tag) values (?,?)",
            [(identifier, tag) for tag in body.tags],
        )
        row = _row(conn, identifier)
        return Reviewed(
            id=identifier,
            category=body.category,
            owner_note=body.owner_note,
            version=1,
            document_title=row["document_title"],
            passage=source,
            tags=body.tags,
        )


def _check(row: dict, body: Remove) -> None:
    _require_confirmation(body.confirmed)
    if row["version"] != body.version:
        raise Conflict("Value bank entry changed; review again.")
    if isinstance(body, Use) and row["source_digest"] != body.source_digest:
        raise Conflict("Value bank source changed; review again.")


def checked_use(conn: sqlite3.Connection, entry_id: str, body: Use) -> Reviewed:
    row = _row(conn, entry_id)
    _check(row, body)
    return _reviewed(conn, row)


def edit(conn: sqlite3.Connection, entry_id: str, body: Edit) -> Reviewed:
    with authority_write(conn):
        row = _row(conn, entry_id)
        if row["version"] != body.version or row["source_digest"] != body.source_digest:
            raise Conflict("Value bank entry changed; review again.")
        source = _exact(conn, row)
        if row["version"] >= MAX_VERSION:
            raise Conflict("Revision limit reached; remove and recreate this entry.")
        if conn.execute(
            "select 1 from mains_value_addition where chunk_id=? and category=? and id<>?",
            (row["chunk_id"], body.category, entry_id),
        ).fetchone():
            raise Conflict("This paragraph already has an entry in that category.")
        conn.execute(
            "update mains_value_addition set category=?,owner_note=?,version=version+1,"
            "attested_at=null,attested_source_digest=null,updated_at=? where id=?",
            (body.category, body.owner_note, datetime.now(UTC).isoformat(), entry_id),
        )
        conn.execute("delete from mains_value_addition_tag where entry_id=?", (entry_id,))
        conn.executemany(
            "insert into mains_value_addition_tag(entry_id,tag) values (?,?)",
            [(entry_id, tag) for tag in body.tags],
        )
        return Reviewed(
            id=entry_id,
            category=body.category,
            owner_note=body.owner_note,
            version=row["version"] + 1,
            document_title=row["document_title"],
            passage=source,
            tags=body.tags,
        )


def attest(conn: sqlite3.Connection, entry_id: str, body: Attest) -> Reviewed:
    """Record or withdraw owner attestation for the exact current passage.

    Attesting rechecks the exact local edition first; a stale source, wrong
    version or wrong digest is refused and leaves attestation unchanged.
    """
    with authority_write(conn):
        row = _row(conn, entry_id)
        if row["version"] != body.version or row["source_digest"] != body.source_digest:
            raise Conflict("Value bank entry changed; review again.")
        source = _exact(conn, row)
        if body.attested and _attestation(row) == "owner-attested":
            return _reviewed(conn, row)
        if not body.attested and _attestation(row) == "unattested":
            return _reviewed(conn, row)
        if row["version"] >= MAX_VERSION:
            raise Conflict("Revision limit reached; remove and recreate this entry.")
        now = datetime.now(UTC).isoformat()
        conn.execute(
            "update mains_value_addition set attested_at=?,attested_source_digest=?,"
            "version=version+1,updated_at=? where id=?",
            (now if body.attested else None, row["source_digest"] if body.attested else None, now, entry_id),
        )
        return Reviewed(
            id=entry_id,
            category=row["category"],
            owner_note=row["owner_note"],
            version=row["version"] + 1,
            document_title=row["document_title"],
            passage=source,
            tags=_tags(conn, entry_id),
            attestation="owner-attested" if body.attested else "unattested",
            attested_at=now if body.attested else None,
        )


def remove(conn: sqlite3.Connection, entry_id: str, body: Remove) -> None:
    with authority_write(conn):
        row = _row(conn, entry_id)
        _check(row, body)
        # No source verification is required to remove a stale private entry.
        conn.execute("delete from mains_value_addition where id=?", (entry_id,))
