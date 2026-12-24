"""Private owner-reviewed OCR transcript, separate from native quotations.

In a book that is being made searchable, the owner's text also replaces the page's OCR paragraphs."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from secrets import token_hex
from typing import Annotated, Literal

import pypdfium2 as pdfium
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from jarvis.library import ocr_book, page_ocr
from jarvis.mains.ocr import MAX_SELECTED_PAGE

PREFIX = "reader_transcript_v1:"
EPOCH = "reader_transcript_epoch_v1"
MAX_RECORDS = 256
MAX_RECORD_BYTES = 65_536
MAX_TOTAL_BYTES = 1 << 20
MAX_TEXT = 16_000
MAX_REQUEST_BYTES = 2 * MAX_RECORD_BYTES + 1024
Digest = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
DocumentId = Annotated[int, Field(ge=1, le=2**63 - 1)]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Key(Closed):
    document_id: DocumentId
    page: int = Field(ge=1, le=MAX_SELECTED_PAGE)


class Proof(Key):
    book_sha256: Digest
    confirmed: bool


class Save(Proof):
    expected_revision: Digest
    text: str = Field(min_length=1, max_length=MAX_TEXT)

    @field_validator("text")
    @classmethod
    def readable(cls, text: str) -> str:
        if not text.strip() or any(ord(c) < 32 and c not in "\r\n\t" for c in text):
            raise ValueError("Enter readable owner-corrected text.")
        text.encode("utf-8", errors="strict")
        return text


class Remove(Key):
    expected_revision: Digest
    confirmed: bool


class _Record(Key):
    book_sha256: Digest
    generation: Digest
    text: str = Field(min_length=1, max_length=MAX_TEXT)

    @field_validator("text")
    @classmethod
    def readable(cls, text: str) -> str:
        return Save.readable(text)


class Status(Key):
    status: Literal["unbound", "pending-check"]
    revision: Digest


class Read(Key):
    status: Literal["unbound", "pending-check", "owner-reviewed"]
    revision: Digest
    text: str | None = None


class SearchIn(Closed):
    document_id: DocumentId
    book_sha256: Digest
    query: str = Field(min_length=1, max_length=120)
    confirmed: bool

    @field_validator("query")
    @classmethod
    def readable_query(cls, text: str) -> str:
        if not text.strip() or not all(c.isprintable() for c in text):
            raise ValueError("Enter readable literal search text.")
        return text


class Hit(Key):
    label: Literal["owner-reviewed transcript, not native PDF quote"] = (
        "owner-reviewed transcript, not native PDF quote"
    )
    matching_line: str | None = None


class SearchOut(Closed):
    status: Literal["verified-edition", "pending-check"]
    hits: list[Hit] = Field(max_length=20)
    more: bool = False


def _sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def _key(key: Key) -> str:
    return PREFIX + _sha(f"{key.document_id}:{key.page}".encode("ascii"))


def unique_fields(pairs: list[tuple]) -> dict:
    values = dict(pairs)
    if len(values) != len(pairs):
        raise ValueError("Duplicate transcript field.")
    return values


def _inventory(conn: sqlite3.Connection) -> tuple[bytes, dict[str, tuple[bytes, _Record]]]:
    meta = conn.execute(
        "select substr(cast(key as blob),1,100),length(cast(key as blob)),typeof(key),"
        "typeof(value_json),length(cast(value_json as blob)) from setting "
        "where cast(key as text) glob ? or cast(key as text)=? limit ?",
        (PREFIX + "*", EPOCH, MAX_RECORDS + 2),
    ).fetchall()
    try:
        if len(meta) > MAX_RECORDS + 1:
            raise ValueError
        keys = []
        total = 0
        epoch = b"no-epoch"
        present = False
        for raw_key, key_len, key_type, value_type, size in meta:
            if key_type != "text" or value_type != "text" or key_len != len(raw_key) or type(size) is not int:
                raise ValueError
            key = raw_key.decode("ascii")
            if key == EPOCH:
                if size != 66:
                    raise ValueError
                present = True
            elif (
                not key.startswith(PREFIX)
                or len(key) != len(PREFIX) + 64
                or not 1 <= size <= MAX_RECORD_BYTES
            ):
                raise ValueError
            total += size
            keys.append(key)
        if total > MAX_TOTAL_BYTES or sum(key != EPOCH for key in keys) > MAX_RECORDS:
            raise ValueError
        rows = {}
        for key in keys:
            raw = conn.execute("select cast(value_json as blob) from setting where key=?", (key,)).fetchone()[
                0
            ]
            value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_fields)
            if key == EPOCH:
                if (
                    not isinstance(value, str)
                    or len(value) != 64
                    or any(c not in "0123456789abcdef" for c in value)
                ):
                    raise ValueError
                epoch = value.encode("ascii")
            else:
                record = _Record.model_validate(value)
                if _key(record) != key:
                    raise ValueError
                rows[key] = (raw, record)
        if rows and not present:
            raise ValueError
        return epoch, rows
    except (ValueError, TypeError, RecursionError, IndexError) as exc:
        raise Conflict(
            "Saved transcripts are invalid or exceed bounds. Clear Library data to remove them."
        ) from exc


def validate_snapshot(conn: sqlite3.Connection) -> None:
    _inventory(conn)


def _status(key: Key, epoch: bytes, rows: dict[str, tuple[bytes, _Record]]) -> Status:
    identifier = _key(key)
    value = rows.get(identifier)
    return Status(
        document_id=key.document_id,
        page=key.page,
        status="pending-check" if value is not None else "unbound",
        revision=_sha(epoch + b"\0" + identifier.encode() + b"\0" + (value[0] if value else b"")),
    )


def status(conn: sqlite3.Connection, key: Key) -> Status:
    return _status(key, *_inventory(conn))


def _rotate(conn: sqlite3.Connection) -> bytes:
    epoch = token_hex(32)
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (EPOCH, json.dumps(epoch)),
    )
    return epoch.encode("ascii")


def _check_source(conn: sqlite3.Connection, body: Proof) -> int:
    if not body.confirmed:
        raise ValueError("Confirm checking this local edition.")
    try:
        doc = page_ocr.current_document(conn, body.document_id, body.page, body.book_sha256)
        raw = page_ocr.checked_bytes(doc, include_bytes=True)
        if raw is None:
            raise ValueError
        # Read just the real page count of the same bounded bytes, no OCR,
        # source extraction, visual coordinates, index or model request.
        with pdfium.PdfDocument(raw) as pdf:
            pages = len(pdf)
        if pages != doc["page_count"] or not 1 <= body.page <= pages:
            raise ValueError
        return pages
    except (page_ocr.Conflict, ValueError, OSError, RuntimeError) as exc:
        raise Conflict("Current scanned PDF edition or page cannot be verified.") from exc


def save(conn: sqlite3.Connection, body: Save) -> Status:
    if not body.confirmed:
        raise ValueError("Explicit owner review is required.")
    if not conn.in_transaction:
        raise RuntimeError("Transcript writes require a transaction.")
    epoch, rows = _inventory(conn)
    current = _status(body, epoch, rows)
    if current.revision != body.expected_revision:
        raise Conflict("Transcript changed; reload before saving.")
    _check_source(conn, body)
    record = _Record(
        document_id=body.document_id,
        page=body.page,
        book_sha256=body.book_sha256,
        generation=token_hex(32),
        text=body.text,
    )
    raw = record.model_dump_json().encode("utf-8")
    key = _key(body)
    rows[key] = (raw, record)
    if (
        len(raw) > MAX_RECORD_BYTES
        or len(rows) > MAX_RECORDS
        or sum(len(v[0]) for v in rows.values()) + 66 > MAX_TOTAL_BYTES
    ):
        raise Conflict("Private transcript storage limit reached.")
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (key, raw.decode("utf-8")),
    )
    ocr_book.save_owner_text(conn, body.document_id, body.book_sha256, body.page, body.text)
    return _status(body, _rotate(conn), rows)


def owner_text(conn: sqlite3.Connection, document_id: int, page: int, book_sha256: str) -> str | None:
    """The saved correction for this exact edition, for the background reader."""
    key = Key(document_id=document_id, page=page)
    value = _inventory(conn)[1].get(_key(key))
    return value[1].text if value is not None and value[1].book_sha256 == book_sha256 else None


def read(conn: sqlite3.Connection, body: Proof) -> Read:
    if not body.confirmed:
        raise ValueError("Explicit local transcript review is required.")
    epoch, rows = _inventory(conn)
    current = _status(body, epoch, rows)
    result = Read(**current.model_dump())
    value = rows.get(_key(body))
    if value is None or value[1].book_sha256 != body.book_sha256:
        return result
    try:
        _check_source(conn, body)
    except Conflict:
        return result
    return result.model_copy(update={"status": "owner-reviewed", "text": value[1].text})


def search(conn: sqlite3.Connection, body: SearchIn) -> SearchOut:
    if not body.confirmed:
        raise ValueError("Explicit local transcript search required.")
    _, rows = _inventory(conn)
    # One current proof for this owner-selected book only. Every result is
    # constrained to the same exact edition and verified real range.
    try:
        count = _check_source(
            conn, Proof(document_id=body.document_id, page=1, book_sha256=body.book_sha256, confirmed=True)
        )
    except Conflict:
        return SearchOut(status="pending-check", hits=[])
    hits = []
    query = body.query.casefold()
    for _, row in sorted(rows.values(), key=lambda pair: pair[1].page):
        if row.document_id != body.document_id or row.book_sha256 != body.book_sha256 or row.page > count:
            continue
        line = next((line for line in row.text.splitlines() if query in line.casefold()), None)
        if line is not None:
            hits.append(
                Hit(
                    document_id=row.document_id,
                    page=row.page,
                    matching_line=line if len(line) <= 600 else None,
                )
            )
    return SearchOut(status="verified-edition", hits=hits[:20], more=len(hits) > 20)


def remove(conn: sqlite3.Connection, body: Remove) -> None:
    if not body.confirmed:
        raise ValueError("Explicit transcript removal confirmation required.")
    if not conn.in_transaction:
        raise RuntimeError("Transcript removal requires a transaction.")
    epoch, rows = _inventory(conn)
    current = _status(body, epoch, rows)
    if current.status == "unbound" or current.revision != body.expected_revision:
        raise Conflict("Transcript changed; reload before removing.")
    removed = rows[_key(body)][1]
    ocr_book.remove_owner_text(conn, body.document_id, removed.book_sha256, body.page)
    conn.execute("delete from setting where key=?", (_key(body),))
    _rotate(conn)


def rotate_restored_epoch(conn: sqlite3.Connection) -> None:
    if not conn.in_transaction:
        raise RuntimeError("Restore requires isolated transaction.")
    validate_snapshot(conn)
    _rotate(conn)


def count(conn: sqlite3.Connection) -> int:
    return conn.execute(
        "select count(*) from setting where cast(key as text) glob ?", (PREFIX + "*",)
    ).fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute(
        "delete from setting where cast(key as text) glob ? or cast(key as text)=?", (PREFIX + "*", EPOCH)
    )
    ocr_book.clear(conn)  # Library data deletion calls this; the paragraphs go with their documents
    _rotate(conn)
