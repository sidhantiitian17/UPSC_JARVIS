"""Owner-attested local paper locators; never official authentication or PDF ingestion."""

import hashlib
import json
import sqlite3
from functools import lru_cache
from pathlib import Path
from secrets import token_hex
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from jarvis.library.compare import Digest, Identity
from jarvis.library.service import LibraryError, get_document, indexed_pdf
from jarvis.library.source_proof import local_source_path

PREFIX = "mains_archive_assoc_v1:"
EPOCH = "mains_archive_assoc_epoch_v1"
MAX_RECORDS = 2048
MAX_TOTAL_BYTES = 1 << 20
MAX_RECORD_BYTES = 512
MAX_PDF_BYTES = 64 << 20
CATALOGUE_SHA256 = "ac08bfdf96aa7406b46b545f77c51f3aa72fb8dc8bdd5bc63fabf9c90b5a385d"
Slot = Literal["language-a", "english-b", "essay", "gs-1", "gs-2", "gs-3", "gs-4", "optional-1", "optional-2"]
State = Literal["unbound", "pending-check", "historical-match", "owner-unverified"]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class PaperKey(Closed):
    year: int = Field(ge=2016, le=2026)
    slot: Slot
    choice: Annotated[str, StringConstraints(max_length=80)] = ""

    def key(self) -> tuple[int, str, str]:
        return self.year, self.slot, self.choice


class Select(PaperKey):
    document_id: Identity


class Save(Select):
    document_sha256: Digest
    expected_revision: Digest | None
    confirmed: bool


class Confirm(PaperKey):
    expected_revision: Digest
    confirmed: bool


class _Record(Select):
    document_sha256: Digest
    generation: Digest


class Status(PaperKey):
    status: State
    revision: Digest
    document_id: Identity | None = None
    document_sha256: Digest | None = None


def _digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _key(paper: PaperKey) -> str:
    return PREFIX + _digest(json.dumps(paper.key(), ensure_ascii=True, separators=(",", ":")).encode())


def unique_fields(pairs: list[tuple]) -> dict:
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate association field.")
        out[key] = value
    return out


@lru_cache(maxsize=1)
def catalogue() -> dict[tuple[int, str, str], str | None]:
    """Exact compact packaged public metadata, generated from the renderer catalogue."""
    try:
        with Path(__file__).with_name("archive_association_catalogue.json").open("rb") as file:
            raw = file.read(200_001)
        if len(raw) > 200_000 or _digest(raw) != CATALOGUE_SHA256:
            raise ValueError
        data = json.loads(raw)
        if not isinstance(data, list) or len(data) > MAX_RECORDS:
            raise ValueError
        unique = {}
        seen = set()
        for year, slot, choice, pin in data:
            key = PaperKey(year=year, slot=slot, choice=choice).key()
            if pin is not None and (
                not isinstance(pin, str) or len(pin) != 64 or any(c not in "0123456789abcdef" for c in pin)
            ):
                raise ValueError
            if key in seen:
                unique.pop(key, None)  # Ambiguous locator cannot be associated.
            else:
                unique[key] = pin
                seen.add(key)
        return unique
    except (OSError, ValueError, TypeError, RecursionError) as exc:
        raise Conflict(
            "Packaged historical metadata unavailable. No paper association can be verified."
        ) from exc


def _read_all(conn: sqlite3.Connection) -> tuple[bytes, dict[str, tuple[bytes, _Record]]]:
    """Bound encoded record inventory before reading any payload."""
    meta = conn.execute(
        "select substr(cast(key as blob),1,100),length(cast(key as blob)),typeof(key),"
        "typeof(value_json),length(cast(value_json as blob)) from setting "
        "where cast(key as text) glob ? or cast(key as text)=? limit ?",
        (PREFIX + "*", EPOCH, MAX_RECORDS + 2),
    ).fetchall()
    total = 0
    keys = []
    epoch = b"no-epoch"
    epoch_present = False
    try:
        if len(meta) > MAX_RECORDS + 1:
            raise ValueError
        for raw_key, key_len, key_type, value_type, size in meta:
            if (
                key_type != "text"
                or value_type != "text"
                or key_len != len(raw_key)
                or not isinstance(size, int)
            ):
                raise ValueError
            key = raw_key.decode("ascii")
            if key == EPOCH:
                if size != 66:
                    raise ValueError
                epoch_present = True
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
            decoded = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_fields)
            if key == EPOCH:
                if (
                    not isinstance(decoded, str)
                    or len(decoded) != 64
                    or any(c not in "0123456789abcdef" for c in decoded)
                ):
                    raise ValueError
                epoch = decoded.encode("ascii")
            else:
                record = _Record.model_validate(decoded)
                if _key(record) != key:
                    raise ValueError
                rows[key] = (raw, record)
        if rows and not epoch_present:
            raise ValueError
        return epoch, rows
    except (ValueError, TypeError, RecursionError, IndexError) as exc:
        raise Conflict(
            "Saved paper associations are invalid or exceed bounds. Clear Library data to remove them."
        ) from exc


def validate_snapshot(conn: sqlite3.Connection) -> None:
    _read_all(conn)


def _status(paper: PaperKey, epoch: bytes, rows: dict[str, tuple[bytes, _Record]]) -> Status:
    key = _key(paper)
    raw, row = rows[key] if key in rows else (b"", None)
    return Status(
        year=paper.year,
        slot=paper.slot,
        choice=paper.choice,
        status="pending-check" if row else "unbound",
        revision=_digest(epoch + b"\0" + key.encode() + b"\0" + raw),
        document_id=row.document_id if row else None,
        document_sha256=row.document_sha256 if row else None,
    )


def status(conn: sqlite3.Connection, paper: PaperKey) -> Status:
    epoch, rows = _read_all(conn)
    return _status(paper, epoch, rows)


def _checked_document(
    conn: sqlite3.Connection, body: Select, expected: str | None = None
) -> tuple[str, State]:
    data = catalogue()
    if body.key() not in data:
        raise Conflict("No uniquely indexed historical paper slot.")
    pin = data[body.key()]
    doc = get_document(conn, body.document_id)
    if doc is None or doc.get("kind") != "pdf":
        raise Conflict("Select an existing authorized Library PDF.")
    sha = doc.get("sha256")
    if not isinstance(sha, str) or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
        raise Conflict("Selected Library edition identity unavailable.")
    if (pin is not None and sha != pin) or (expected is not None and sha != expected):
        raise Conflict("Selected PDF digest differs from this paper edition or association.")
    try:
        local_source_path(doc.get("path"), canonical=True)
        indexed_pdf(doc, max_bytes=MAX_PDF_BYTES)
    except (LibraryError, OSError, RuntimeError) as exc:
        raise Conflict(
            "Selected local PDF is unavailable, changed or outside the safe edition check."
        ) from exc
    return sha, "historical-match" if pin is not None else "owner-unverified"


def preview(conn: sqlite3.Connection, body: Select) -> Status:
    current = status(conn, body)
    sha, state = _checked_document(conn, body)
    return Status(
        year=body.year,
        slot=body.slot,
        choice=body.choice,
        revision=current.revision,
        status=state,
        document_id=body.document_id,
        document_sha256=sha,
    )


def _rotate(conn: sqlite3.Connection) -> bytes:
    value = token_hex(32)
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (EPOCH, json.dumps(value)),
    )
    return value.encode("ascii")


def save(conn: sqlite3.Connection, body: Save) -> Status:
    if not body.confirmed:
        raise ValueError("Explicit owner confirmation is required.")
    if not conn.in_transaction:
        raise RuntimeError("Association writes must be transactional.")
    epoch, rows = _read_all(conn)
    current = _status(body, epoch, rows)
    if current.revision != body.expected_revision:
        raise Conflict("Paper association changed; preview again.")
    sha, _ = _checked_document(conn, body, expected=body.document_sha256)
    record = _Record(
        year=body.year,
        slot=body.slot,
        choice=body.choice,
        document_id=body.document_id,
        document_sha256=sha,
        generation=token_hex(32),
    )
    raw = record.model_dump_json().encode("utf-8")
    key = _key(body)
    rows[key] = (raw, record)
    if (
        len(raw) > MAX_RECORD_BYTES
        or len(rows) > MAX_RECORDS
        or sum(len(v[0]) for v in rows.values()) + 66 > MAX_TOTAL_BYTES
    ):
        raise Conflict("Paper association storage limit reached.")
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (key, raw.decode("utf-8")),
    )
    return _status(body, _rotate(conn), rows)


def recheck(conn: sqlite3.Connection, body: Confirm) -> Status:
    if not body.confirmed:
        raise ValueError("Confirm checking this exact saved association.")
    current = status(conn, body)
    if (
        body.expected_revision != current.revision
        or current.document_id is None
        or current.document_sha256 is None
    ):
        raise Conflict("Saved paper association changed; reload.")
    select = Select(year=body.year, slot=body.slot, choice=body.choice, document_id=current.document_id)
    try:
        _, state = _checked_document(conn, select, current.document_sha256)
    except Conflict:
        return current
    return current.model_copy(update={"status": state})


def remove(conn: sqlite3.Connection, body: Confirm) -> None:
    if not body.confirmed:
        raise ValueError("Confirm removing this paper association.")
    if not conn.in_transaction:
        raise RuntimeError("Association removal must be transactional.")
    current = status(conn, body)
    if current.document_id is None or current.revision != body.expected_revision:
        raise Conflict("Saved paper association changed; reload.")
    conn.execute("delete from setting where key=?", (_key(body),))
    _rotate(conn)


def rotate_restored_epoch(conn: sqlite3.Connection) -> None:
    """Invalidate pre-backup association receipts even for previously empty slots."""
    if not conn.in_transaction:
        raise RuntimeError("Restore epoch rotation requires an isolated transaction.")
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
    _rotate(conn)
