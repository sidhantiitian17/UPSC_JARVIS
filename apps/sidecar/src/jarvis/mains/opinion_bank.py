"""Private owner-authored reasoning. Optional source locators never imply factual validation."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass
from secrets import token_hex
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator, model_validator

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest, Identity, PassageRef

NOTE_PREFIX = "opinion_note_v1:"
SOURCE_PREFIX = "opinion_source_v1:"
MAX_RECORDS = 128
MAX_NOTE_BYTES = 24_000
MAX_SOURCE_BYTES = 512
MAX_TOTAL_BYTES = 1 << 20
OpinionId = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Issue = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
SourceAction = Literal["keep", "attach", "clear"]
SourceStatus = Literal["none", "pending-check", "verified-local-edition"]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Reasoning(Closed):
    issue: Issue
    pro: Reason
    con: Reason
    tradeoff: Reason
    conclusion: Reason

    @field_validator("issue", "pro", "con", "tradeoff", "conclusion")
    @classmethod
    def readable(cls, value: str) -> str:
        if any(ord(char) < 32 and char not in "\n\t" for char in value):
            raise ValueError("Use readable private text.")
        value.encode("utf-8", errors="strict")
        return value


class _Stored(Reasoning):
    generation: Digest


class Create(Reasoning):
    confirmed: bool
    source: PassageRef | None = None


class Edit(Reasoning):
    confirmed: bool
    expected_revision: Digest
    source_action: SourceAction
    source: PassageRef | None = None

    @model_validator(mode="after")
    def exact_action(self) -> Self:
        if (self.source_action == "attach") != (self.source is not None):
            raise ValueError("Choose an exact source for attach only.")
        return self


class Confirm(Closed):
    expected_revision: Digest
    confirmed: bool


class Select(Closed):
    document_id: Identity
    chunk_id: Identity


class Inventory(Closed):
    id: OpinionId
    issue: Issue
    revision: Digest
    source_status: Literal["none", "pending-check"]


class Detail(Reasoning):
    id: OpinionId
    revision: Digest
    source: PassageRef | None
    source_status: Literal["none", "pending-check"]


class Review(Closed):
    status: SourceStatus
    passage: ComparedPassage | None = None


@dataclass(frozen=True)
class _Entry:
    note: _Stored
    source: PassageRef | None
    note_raw: bytes
    source_raw: bytes | None

    @property
    def revision(self) -> str:
        return hashlib.sha256(self.note_raw + b"\0" + (self.source_raw or b"")).hexdigest()

    @property
    def size(self) -> int:
        return len(self.note_raw) + len(self.source_raw or b"")


_WHERE = "(cast(key as text) glob ? or cast(key as text) glob ?)"
_PATTERNS = (NOTE_PREFIX + "*", SOURCE_PREFIX + "*")


def unique_fields(pairs: list[tuple]) -> dict:
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate private record field.")
        out[key] = value
    return out


def _load(conn: sqlite3.Connection) -> dict[str, _Entry]:
    # Read metadata before materializing any record values. This also catches
    # malformed byte-valued keys in our namespace and enforces aggregate limits.
    metadata = conn.execute(
        "select substr(cast(key as blob),1,64),length(cast(key as blob)),typeof(key),"
        "typeof(value_json),length(cast(value_json as blob)) from setting "
        f"where {_WHERE} limit ?",
        (*_PATTERNS, MAX_RECORDS * 2 + 1),
    ).fetchall()
    if len(metadata) > MAX_RECORDS * 2:
        raise Conflict("Private opinion bank exceeds its record bounds.")
    note_keys = set()
    source_keys = set()
    total = 0
    try:
        for raw_key, key_size, key_type, value_type, value_size in metadata:
            if key_type != "text" or value_type != "text" or key_size != len(raw_key):
                raise ValueError
            key = raw_key.decode("utf-8", errors="strict")
            prefix = NOTE_PREFIX if key.startswith(NOTE_PREFIX) else SOURCE_PREFIX
            suffix = key[len(prefix) :]
            if len(suffix) != 32 or any(c not in "0123456789abcdef" for c in suffix):
                raise ValueError
            limit = MAX_NOTE_BYTES if prefix == NOTE_PREFIX else MAX_SOURCE_BYTES
            if not isinstance(value_size, int) or not 1 <= value_size <= limit:
                raise ValueError
            total += value_size
            (note_keys if prefix == NOTE_PREFIX else source_keys).add(suffix)
        if len(note_keys) > MAX_RECORDS or not source_keys <= note_keys or total > MAX_TOTAL_BYTES:
            raise ValueError
        out = {}
        for ident in sorted(note_keys):
            raw = conn.execute(
                "select cast(value_json as blob) from setting where key=?", (NOTE_PREFIX + ident,)
            ).fetchone()[0]
            source_raw = None
            if ident in source_keys:
                source_raw = conn.execute(
                    "select cast(value_json as blob) from setting where key=?", (SOURCE_PREFIX + ident,)
                ).fetchone()[0]
            note = _Stored.model_validate(json.loads(raw.decode("utf-8"), object_pairs_hook=unique_fields))
            source = (
                PassageRef.model_validate(
                    json.loads(source_raw.decode("utf-8"), object_pairs_hook=unique_fields)
                )
                if source_raw is not None
                else None
            )
            out[ident] = _Entry(note, source, raw, source_raw)
        if sum(row.size for row in out.values()) != total:
            raise ValueError
        return out
    except (ValueError, TypeError, RecursionError, IndexError) as exc:
        raise Conflict(
            "Private opinion bank is invalid or exceeds its bounds. Use privacy controls to clear it."
        ) from exc


def validate_snapshot(conn: sqlite3.Connection) -> None:
    """Validate portable record structure without opening any source file."""
    _load(conn)


def _entry(records: dict[str, _Entry], ident: str) -> _Entry:
    if ident not in records:
        raise KeyError(ident)
    return records[ident]


def _detail(ident: str, record: _Entry) -> Detail:
    return Detail(
        **record.note.model_dump(exclude={"generation"}),
        id=ident,
        revision=record.revision,
        source=record.source,
        source_status="pending-check" if record.source else "none",
    )


def inventory(conn: sqlite3.Connection) -> list[Inventory]:
    return [
        Inventory(
            id=ident,
            issue=row.note.issue,
            revision=row.revision,
            source_status="pending-check" if row.source else "none",
        )
        for ident, row in _load(conn).items()
    ]


def read(conn: sqlite3.Connection, ident: str) -> Detail:
    return _detail(ident, _entry(_load(conn), ident))


def preview_source(conn: sqlite3.Connection, body: Select) -> ComparedPassage:
    return ComparedPassage.model_validate(annotations.preview(conn, body.document_id, body.chunk_id))


def _exact(conn: sqlite3.Connection, source: PassageRef) -> ComparedPassage:
    result = preview_source(conn, Select(document_id=source.document_id, chunk_id=source.chunk_id))
    if result.source_digest != source.source_digest:
        raise Conflict("Local source changed. Review the exact current paragraph again.")
    return result


def _revision(record: _Entry, expected: str) -> None:
    if record.revision != expected:
        raise Conflict("Private opinion changed. Reopen it before saving or reviewing.")


def review_source(conn: sqlite3.Connection, ident: str, expected: str) -> Review:
    record = _entry(_load(conn), ident)
    _revision(record, expected)
    if record.source is None:
        return Review(status="none")
    try:
        return Review(status="verified-local-edition", passage=_exact(conn, record.source))
    except (KeyError, annotations.AnnotationConflict, Conflict):
        return Review(status="pending-check")


def _new(body: Reasoning, source: PassageRef | None) -> _Entry:
    note = _Stored(**body.model_dump(include=set(Reasoning.model_fields)), generation=token_hex(32))
    raw = note.model_dump_json().encode("utf-8", errors="strict")
    source_raw = source.model_dump_json().encode("utf-8") if source else None
    if len(raw) > MAX_NOTE_BYTES or len(source_raw or b"") > MAX_SOURCE_BYTES:
        raise Conflict("Private opinion exceeds encoded record bounds.")
    return _Entry(note, source, raw, source_raw)


def _store(conn: sqlite3.Connection, ident: str, row: _Entry, records: dict[str, _Entry]) -> Detail:
    if not conn.in_transaction:
        raise RuntimeError("Private opinion writes must be transactional.")
    old = records.get(ident)
    total = sum(entry.size for entry in records.values()) - (old.size if old else 0) + row.size
    if total > MAX_TOTAL_BYTES or (old is None and len(records) >= MAX_RECORDS):
        raise Conflict("Private opinion bank is full. Remove an entry first.")
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (NOTE_PREFIX + ident, row.note_raw.decode("utf-8")),
    )
    if row.source_raw is None:
        conn.execute("delete from setting where key=?", (SOURCE_PREFIX + ident,))
    else:
        conn.execute(
            "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
            (SOURCE_PREFIX + ident, row.source_raw.decode("utf-8")),
        )
    return _detail(ident, row)


def create(conn: sqlite3.Connection, body: Create) -> Detail:
    if not body.confirmed:
        raise ValueError("Confirm saving your private opinion.")
    records = _load(conn)
    if body.source:
        _exact(conn, body.source)
    ident = uuid4().hex
    if ident in records:
        raise Conflict("Private opinion ID collision. Retry.")
    return _store(conn, ident, _new(body, body.source), records)


def edit(conn: sqlite3.Connection, ident: str, body: Edit) -> Detail:
    if not body.confirmed:
        raise ValueError("Confirm saving your private opinion.")
    records = _load(conn)
    current = _entry(records, ident)
    _revision(current, body.expected_revision)
    if body.source_action == "attach":
        assert body.source is not None
        _exact(conn, body.source)
    source = current.source if body.source_action == "keep" else body.source
    return _store(conn, ident, _new(body, source), records)


def remove(conn: sqlite3.Connection, ident: str, body: Confirm) -> None:
    if not body.confirmed:
        raise ValueError("Confirm removing this private opinion.")
    if not conn.in_transaction:
        raise RuntimeError("Private opinion writes must be transactional.")
    _revision(_entry(_load(conn), ident), body.expected_revision)
    conn.execute("delete from setting where key in (?,?)", (NOTE_PREFIX + ident, SOURCE_PREFIX + ident))


def count(conn: sqlite3.Connection) -> int:
    # Count an orphan source as clearable data too; the privacy UI disables
    # removal at zero. Matching healthy note+source keys count only once.
    return conn.execute(
        "select count(*) from (select substr(cast(key as blob),?) from setting "
        "where cast(key as text) glob ? union select substr(cast(key as blob),?) "
        "from setting where cast(key as text) glob ?)",
        (len(NOTE_PREFIX) + 1, NOTE_PREFIX + "*", len(SOURCE_PREFIX) + 1, SOURCE_PREFIX + "*"),
    ).fetchone()[0]


def detach_sources(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where cast(key as text) glob ?", (SOURCE_PREFIX + "*",))


def clear(conn: sqlite3.Connection) -> None:
    conn.execute(f"delete from setting where {_WHERE}", _PATTERNS)
