"""Owner-attested syllabus reference, pinned to exact local edition and ontology node."""

import hashlib
import json
import re
import sqlite3
from secrets import token_hex
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest, Identity
from jarvis.syllabus.active_ontology import CheckedRoster, active_node, checked_roster, digest

PREFIX = "syllabus_source_ref:"
NOTICE = "https://upsc.gov.in/uploads/2026/05/Civil-Services-Preliminary-Examination-2026-Notice-E.pdf"


class SourceRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    document_id: int = Field(gt=0)
    chunk_id: int = Field(gt=0)


class SaveRef(SourceRef):
    source_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    node_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool
    expected_mapping_revision: Digest | None


class RemoveRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_mapping_revision: Digest | None


class SourceEvidence(ComparedPassage):
    node_revision: Digest
    mapping_revision: Digest | None


class _StoredMapping(SourceRef):
    document_id: Identity
    chunk_id: Identity
    node_revision: Digest
    source_digest: Digest
    generation: Digest | None = None
    version: Literal[2] | None = None


class Status(BaseModel):
    status: Literal["page-not-verified", "owner-mapped"]
    official_notice: str = NOTICE
    source: SourceEvidence | None = None
    mapping_revision: Digest | None = None
    invalid_mapping: bool = False
    pending_reconfirmation: bool = False


class RosterIntegrityConflict(RuntimeError):
    pass


def reference_roster(conn: sqlite3.Connection, *, available: bool) -> CheckedRoster | None:
    try:
        roster = checked_roster(conn, available=available)
    except sqlite3.Error as exc:
        raise RosterIntegrityConflict("Loaded ontology unavailable. Reload before retrying.") from exc
    if available and roster is None:
        raise RosterIntegrityConflict("Loaded ontology integrity failed. Reload before retrying.")
    return roster


def node_revision(conn: sqlite3.Connection, node_id: str, *, roster: CheckedRoster | None) -> str | None:
    # Owner source mappings permit all active node kinds, even a draft. The
    # active lineage includes reviewed/source and every ancestor's row.
    active = active_node(conn, node_id, roster=roster)
    if active is None:
        return None
    return digest(
        [
            "syllabus-source-reference-v2",
            node_id,
            active.generation,
            active.roster_sha256,
            active.lineage_sha256,
        ]
    )


def _record(conn: sqlite3.Connection, node_id: str) -> tuple[dict, str | None, bool]:
    # Ask SQLite for raw bytes even if a corrupt TEXT value cannot be decoded.
    # A BLOB containing valid-looking JSON is still not an owner mapping.
    row = conn.execute(
        "select typeof(value_json), cast(value_json as blob) from setting where key=?",
        (PREFIX + node_id,),
    ).fetchone()
    if row is None:
        return {}, None, False
    storage_type, raw = row
    revision = hashlib.sha256(storage_type.encode("ascii") + b"\0" + (raw or b"")).hexdigest()
    if storage_type != "text":
        return {}, revision, True
    try:
        value = json.loads(raw.decode("utf-8", errors="strict"))
        if (
            isinstance(value, dict)
            and set(value) == {"generation"}
            and isinstance(value["generation"], str)
            and re.fullmatch(r"[a-f0-9]{64}", value["generation"])
        ):
            return {}, revision, False
        return _StoredMapping.model_validate(value).model_dump(), revision, False
    except (ValueError, TypeError, RecursionError):
        return {}, revision, True


def stored_mapping(conn: sqlite3.Connection, node_id: str) -> dict:
    """Strictly decoded owner mapping; caller must still check its edition and active node."""
    return _record(conn, node_id)[0]


def source_preview(
    conn: sqlite3.Connection, node_id: str, body: SourceRef, *, roster: CheckedRoster | None
) -> dict:
    revision = node_revision(conn, node_id, roster=roster)
    if revision is None:
        raise HTTPException(
            409, "Syllabus node is not current in the loaded ontology. Reload and review first."
        )
    try:
        return {
            **annotations.preview(conn, body.document_id, body.chunk_id),
            "node_revision": revision,
            "mapping_revision": _record(conn, node_id)[1],
        }
    except KeyError:
        raise HTTPException(404, "Local PDF paragraph not found") from None
    except annotations.AnnotationConflict:
        raise HTTPException(409, "Local PDF paragraph is no longer source-verified") from None


def save(conn: sqlite3.Connection, node_id: str, body: SaveRef, *, roster: CheckedRoster | None) -> Status:
    if not body.confirmed:
        raise HTTPException(422, "Owner confirmation required")
    source = source_preview(conn, node_id, body, roster=roster)
    revision = source["node_revision"]
    if (
        source["source_digest"] != body.source_digest
        or revision != body.node_revision
        or source["mapping_revision"] != body.expected_mapping_revision
    ):
        raise HTTPException(409, "Review the current PDF paragraph first")
    record = {
        "version": 2,
        "node_revision": revision,
        "document_id": body.document_id,
        "chunk_id": body.chunk_id,
        "source_digest": body.source_digest,
        "generation": token_hex(32),
    }
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (PREFIX + node_id, json.dumps(record)),
    )
    return read(conn, node_id, roster=roster)


def read(conn: sqlite3.Connection, node_id: str, *, roster: CheckedRoster | None) -> Status:
    record, mapping_revision, invalid_mapping = _record(conn, node_id)
    if (
        mapping_revision is None
        and conn.execute("select 1 from syllabus_node where id=?", (node_id,)).fetchone() is None
    ):
        raise HTTPException(404, "Syllabus node not found")
    revision = node_revision(conn, node_id, roster=roster)
    try:
        if revision is not None and record.get("version") == 2 and record["node_revision"] == revision:
            source = source_preview(
                conn,
                node_id,
                SourceRef(document_id=record["document_id"], chunk_id=record["chunk_id"]),
                roster=roster,
            )
            if source["source_digest"] == record["source_digest"]:
                return Status(status="owner-mapped", source=source, mapping_revision=mapping_revision)
    except (ValueError, TypeError, KeyError, HTTPException):
        pass
    return Status(
        status="page-not-verified",
        mapping_revision=mapping_revision,
        invalid_mapping=invalid_mapping,
        pending_reconfirmation=bool(record),
    )


def clear(conn: sqlite3.Connection, node_id: str, body: RemoveRef) -> None:
    revision = _record(conn, node_id)[1]
    if (
        revision is None
        and conn.execute("select 1 from syllabus_node where id=?", (node_id,)).fetchone() is None
    ):
        raise HTTPException(404, "Syllabus node not found")
    if revision != body.expected_mapping_revision:
        raise HTTPException(409, "Mapping changed; refresh before removing")
    # Tombstone generation prevents an old empty-mapping preview from being
    # replayed after an add/remove cycle. It retains no document or passage.
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (PREFIX + node_id, json.dumps({"generation": token_hex(32)})),
    )
