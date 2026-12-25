"""Explicit private Anki-importable text export; no new reveal or scheduling mutation."""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import re
import sqlite3
import unicodedata
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from jarvis.review import anki_pack
from jarvis.review import fsrs_service as fsrs

MAX_CARDS = 100
MAX_BYTES = 2 * 1024 * 1024
Digest = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
CardId = Annotated[int, Field(ge=1, le=2**53 - 1)]
FORMAT = "anki-tsv"
HEADER = (
    "#separator:Tab\n#html:false\n"
    "#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n"
)
# Refuse likely active syntax, private path and credential shapes rather than edit
# owner content. This is not a semantic secret detector; the exact preview is essential.
UNSAFE = re.compile(
    r"<\s*/?\s*[A-Za-z!?]|\[sound\s*:|(?:https?|file|javascript|data|ftp)\s*:"
    r"""|\\|(?:^|[\s('"=])(?:/|~/|\.\./)[^\s]+"""
    r"|&(?:lt|gt|#0*60|#x0*3c);|%3c|(?:[A-Za-z0-9_.-]+/)+[A-Za-z0-9_.-]+\.(?:pdf|docx?|png|jpe?g|mp[34])\b"
    r"|(?:api[-_ ]?key|password|secret|token|authorization)\s*[:=]"
    r"|\bbearer\s+\S+|\b(?:sk-|ghp_|github_pat_|AIza|AKIA)[A-Za-z0-9_-]+"
    r"|[A-Za-z0-9_+/=-]{32,}",
    re.IGNORECASE,
)


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Ref(Closed):
    card_id: CardId
    revision: Digest


class Selection(Closed):
    cards: list[Ref] = Field(min_length=1, max_length=MAX_CARDS)
    private_use: Literal[True]

    @field_validator("private_use", mode="before")
    @classmethod
    def require_owner_true(cls, value):
        if value is not True:
            raise ValueError("Explicit private-use confirmation required.")
        return value


class Materialize(Selection):
    preview_digest: Digest


class Candidate(Ref):
    label: str
    due: str


class Inventory(Closed):
    format: Literal["anki-tsv"] = FORMAT
    scanned: int
    skipped_unexposed: int
    skipped_unsafe: int
    omitted_eligible_queue: int
    items: list[Candidate]


class Row(Ref):
    note_id: str
    front: str
    back: str
    due: str
    source: str


class Preview(Closed):
    format: Literal["anki-tsv"] = FORMAT
    preview_digest: Digest
    file_sha256: Digest
    byte_count: int
    rows: list[Row]


class Receipt(Closed):
    format: Literal["anki-tsv"] = FORMAT
    preview_digest: Digest
    file_sha256: Digest
    byte_count: int
    tsv: str


class PackReceipt(Closed):
    format: Literal["anki-apkg"] = "anki-apkg"
    preview_digest: Digest
    file_sha256: Digest
    byte_count: int
    apkg_base64: str


def _safe(value: str, limit: int) -> str:
    if (
        not isinstance(value, str)
        or not value.strip()
        or len(value) > limit
        or value.lstrip()[0] in "=+-@"
        or any(unicodedata.category(c) in {"Cc", "Cf", "Cs"} and c not in "\n\t\r" for c in value)
        or UNSAFE.search(value)
    ):
        raise ValueError("Unsafe or unsupported card text.")
    value.encode("utf-8", errors="strict")
    return value


def _hash(value) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()
    ).hexdigest()


def _row(conn: sqlite3.Connection, item: dict) -> Row:
    stem = _safe(item["stem"], 4000)
    options = item["options"]
    if not isinstance(options, list) or not 2 <= len(options) <= 10:
        raise ValueError
    choices = [_safe(option, 2000) for option in options]
    index = item["answer_index"]
    if type(index) is not int or not 0 <= index < len(choices):
        raise ValueError
    front = _safe(stem + "\n" + "\n".join(f"{i + 1}. {value}" for i, value in enumerate(choices)), 24_100)
    due = datetime.fromisoformat(item["due"])
    if due.utcoffset() is None:
        raise ValueError
    due_text = due.isoformat()
    # Due is a descriptive timestamp, never a portable Anki scheduling field.
    if len(due_text) > 40:
        raise ValueError
    source = "Local source-linked recall"
    origin = item["pyq_source"]
    if origin is not None:
        if type(origin["year"]) is not int or type(origin["number"]) is not int:
            raise ValueError
        paper = _safe(origin["paper"], 80)
        source = f"PYQ {origin['year']} {paper} question {origin['number']}"
    metadata = conn.execute(
        "select created_at,question_id from card where id=?", (item["card_id"],)
    ).fetchone()
    if metadata is None or metadata["question_id"] != item["question_id"]:
        raise ValueError
    # Local card generation identity changes with actual Q/A, not due date or FSRS state.
    note_id = "jarvis-" + _hash(
        [item["card_id"], metadata["question_id"], metadata["created_at"], front, choices[index], source]
    )
    return Row(
        card_id=item["card_id"],
        revision=item["revision"],
        note_id=note_id,
        front=front,
        back=choices[index],
        due=due_text,
        source=source,
    )


def _candidate_rows(conn: sqlite3.Connection) -> tuple[list[Row], int, int, int, int]:
    queue = fsrs.queue(conn)
    rows: list[Row] = []
    unexposed = unsafe = 0
    scanned = min(len(queue), MAX_CARDS)
    for item in queue[:MAX_CARDS]:
        # No answer material is used until existing exact-generation exposure is proven.
        if not fsrs._has_exposure(conn, item["card_id"], item["revision"]):
            unexposed += 1
            continue
        try:
            rows.append(_row(conn, item))
        except (KeyError, TypeError, ValueError, UnicodeError, RecursionError, OverflowError):
            unsafe += 1
    return rows, scanned, unexposed, unsafe, max(0, len(queue) - scanned)


def inventory(conn: sqlite3.Connection) -> Inventory:
    rows, scanned, unexposed, unsafe, omitted = _candidate_rows(conn)
    return Inventory(
        scanned=scanned,
        skipped_unexposed=unexposed,
        skipped_unsafe=unsafe,
        omitted_eligible_queue=omitted,
        items=[
            Candidate(
                card_id=row.card_id,
                revision=row.revision,
                label=row.front.strip().splitlines()[0][:200],
                due=row.due,
            )
            for row in rows
        ],
    )


def preview(conn: sqlite3.Connection, selection: Selection) -> tuple[Preview, str]:
    by_id = {r.card_id: r for r in _candidate_rows(conn)[0]}
    if len({ref.card_id for ref in selection.cards}) != len(selection.cards):
        raise ValueError("Select distinct cards.")
    rows = []
    for ref in selection.cards:
        row = by_id.get(ref.card_id)
        if row is None or row.revision != ref.revision:
            raise Conflict(
                "One or more cards changed, are not exposed, or cannot be exported. Refresh the selection."
            )
        rows.append(row)
    buffer = io.StringIO(newline="")
    buffer.write(HEADER)
    writer = csv.writer(buffer, delimiter="\t", quoting=csv.QUOTE_ALL, lineterminator="\n")
    for row in rows:
        writer.writerow([row.note_id, row.front, row.back, row.due, row.source])
    tsv = buffer.getvalue()
    raw = tsv.encode("utf-8")
    if len(raw) > MAX_BYTES:
        raise ValueError("Select fewer cards: private export exceeds the byte limit.")
    file_sha = hashlib.sha256(raw).hexdigest()
    digest = _hash([FORMAT, [ref.model_dump() for ref in selection.cards], file_sha])
    return Preview(preview_digest=digest, file_sha256=file_sha, byte_count=len(raw), rows=rows), tsv


def materialize(conn: sqlite3.Connection, selection: Materialize) -> Receipt:
    checked, tsv = preview(conn, selection)
    if checked.preview_digest != selection.preview_digest:
        raise Conflict("The selected export changed. Preview again.")
    return Receipt(
        preview_digest=checked.preview_digest,
        file_sha256=checked.file_sha256,
        byte_count=checked.byte_count,
        tsv=tsv,
    )


def _stable_id(conn: sqlite3.Connection, card_id: int) -> str:
    """One Anki note for the life of a card: its text, answer and due date are not part of the ID."""
    row = conn.execute("select question_id, created_at from card where id=?", (card_id,)).fetchone()
    return "jarvis-" + _hash([card_id, row["question_id"], row["created_at"]])[:32]


def pack(conn: sqlite3.Connection, selection: Materialize, at: datetime | None = None) -> PackReceipt:
    """The same reviewed rows as an Anki deck. The digest is the one of the reviewed preview."""
    checked, _ = preview(conn, selection)
    if checked.preview_digest != selection.preview_digest:
        raise Conflict("The selected export changed. Preview again.")
    notes = [
        anki_pack.PackNote(
            card_id=row.card_id,
            guid=_stable_id(conn, row.card_id),
            front=row.front,
            back=row.back,
            source=row.source,
            due=row.due,
        )
        for row in checked.rows
    ]
    raw = anki_pack.build(notes, at or datetime.now(UTC))
    if len(raw) > MAX_BYTES:
        raise ValueError("Select fewer cards: private export exceeds the byte limit.")
    return PackReceipt(
        preview_digest=checked.preview_digest,
        file_sha256=hashlib.sha256(raw).hexdigest(),
        byte_count=len(raw),
        apkg_base64=base64.b64encode(raw).decode("ascii"),
    )
