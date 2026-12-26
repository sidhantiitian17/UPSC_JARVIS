"""M7.9 Topper-diff: rights-gated, local-only reference copies + paragraph/word diff.

Privacy: bytes live only in the local SQLite database; there is no URL fetch,
no sharing/export path and no verified-topper label. The owner attests rights
and that the copy is not paywalled/scraped; the app cannot verify that claim.
Diffing needs text in ``reference_text``: the owner's own transcript, the
Library extractor for PDFs, or local OCR read as a machine suggestion that
is persisted only when the owner corrects it and explicitly saves it.
"""

from __future__ import annotations

import base64
import difflib
import hashlib
import re
import sqlite3
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.extract import extract_pages
from jarvis.mains import ocr

MAX_BYTES = 8 * 1024 * 1024
MAX_ENCODED = 4 * ((MAX_BYTES + 2) // 3)
MAX_TEXT = 16_000
_KINDS = {".pdf": "pdf", ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg"}
_MEDIA = {"pdf": "application/pdf", "png": "image/png", "jpeg": "image/jpeg"}


class TopperError(ValueError):
    """Safe-to-show refusal (maps to 422)."""


class DuplicateCopy(TopperError):
    pass


class NoReferenceText(TopperError):
    """Copy has no diffable text yet (maps to 409)."""


class UploadIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=1, max_length=MAX_ENCODED)
    # Rights gate: all three must hold; a URL field is rejected by extra="forbid".
    rights_attested: Literal[True]
    source_declaration: Literal["own", "authorized_private"]
    not_paywalled_or_scraped: Literal[True]
    reference_text: str | None = Field(default=None, max_length=MAX_TEXT)


class DiffIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    attempt_id: int = Field(ge=1, le=2**63 - 1)


class ReferenceTextIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    reference_text: str = Field(min_length=1, max_length=MAX_TEXT)
    # Saving corrected OCR/transcript text is explicit, never a side effect.
    confirm: Literal[True]


class OcrSuggestionOut(BaseModel):
    copy_id: int
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    status: Literal["machine-suggestion"] = "machine-suggestion"
    limitations: Literal[
        "Local OCR machine suggestion, correct before saving. Nothing is saved until you "
        "press Save corrected text."
    ] = (
        "Local OCR machine suggestion, correct before saving. Nothing is saved until you "
        "press Save corrected text."
    )


class AnnotationIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    attempt_id: int = Field(ge=1, le=2**63 - 1)
    annotation: str = Field(min_length=1, max_length=2000)


class CopyOut(BaseModel):
    id: int
    title: str
    kind: Literal["pdf", "png", "jpeg"]
    sha256: str
    byte_size: int
    has_reference_text: bool
    source_declaration: Literal["own", "authorized_private"]
    rights_attested_at: str
    created_at: str
    annotation: str | None = None


class CopyList(BaseModel):
    copies: list[CopyOut]


class WordOp(BaseModel):
    op: Literal["equal", "insert", "delete", "replace"]
    text: str


class ParagraphDiff(BaseModel):
    status: Literal["same", "changed", "only_mine", "only_reference"]
    mine: str
    reference: str
    word_ops: list[WordOp]


class DiffOut(BaseModel):
    copy_id: int
    attempt_id: int
    attempt_revision: int
    paragraphs: list[ParagraphDiff]
    counts: dict[str, int]
    note: Literal[
        "Structural paragraph/word differences only. Not a score, grade, or proof of topper status."
    ] = "Structural paragraph/word differences only. Not a score, grade, or proof of topper status."


class TopperAnnotationOut(BaseModel):
    copy_id: int
    attempt_id: int
    annotation: str
    updated_at: str


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _detect(title: str, raw: bytes) -> str:
    suffix = title.lower().rsplit(".", 1)[-1] if "." in title else ""
    kind = _KINDS.get("." + suffix)
    magic = (
        raw.startswith(b"%PDF-")
        if kind == "pdf"
        else raw.startswith(b"\x89PNG\r\n\x1a\n")
        if kind == "png"
        else raw.startswith(b"\xff\xd8\xff")
        if kind == "jpeg"
        else False
    )
    if kind is None or not magic:
        raise TopperError("Choose a PDF, PNG or JPEG file whose contents match its name.")
    return kind


def _clean_text(text: str | None) -> str | None:
    if text is None:
        return None
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return None
    if any((ord(ch) < 32 and ch not in "\t\n") or 127 <= ord(ch) <= 159 for ch in cleaned):
        raise TopperError("Reference text must be plain text without control characters.")
    return cleaned[:MAX_TEXT]


def _row_out(row: sqlite3.Row, annotation: str | None = None) -> CopyOut:
    return CopyOut(
        id=row["id"],
        title=row["title"],
        kind=row["kind"],
        sha256=row["sha256"],
        byte_size=row["byte_size"],
        has_reference_text=bool(row["has_reference_text"])
        if "has_reference_text" in row.keys()
        else row["reference_text"] is not None,
        source_declaration=row["source_declaration"],
        rights_attested_at=row["rights_attested_at"],
        created_at=row["created_at"],
        annotation=annotation,
    )


def upload(conn: sqlite3.Connection, body: UploadIn) -> CopyOut:
    title = re.sub(r"[\x00-\x1f\x7f/\\]", " ", body.title).strip()[:200]
    if not title:
        raise TopperError("Give the copy a title.")
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
    except ValueError:
        raise TopperError("Invalid file bytes.") from None
    if not 1 <= len(raw) <= MAX_BYTES:
        raise TopperError("Choose a file of 8 MB or less.")
    kind = _detect(title, raw)
    reference = _clean_text(body.reference_text)
    if kind == "pdf" and reference is None:
        try:
            reference = _clean_text("\n\n".join(p.strip() for p in extract_pages(raw) if p.strip()))
        except Exception:
            raise TopperError("This PDF could not be read.") from None
    digest = hashlib.sha256(raw).hexdigest()
    existing = conn.execute("select * from topper_copy where sha256 = ?", (digest,)).fetchone()
    if existing is not None:
        # Identical re-upload dedupes; any differing title/declaration/reference
        # is an explicit conflict, never a silent overwrite (H7).
        if (
            title != existing["title"]
            or body.source_declaration != existing["source_declaration"]
            or (
                reference is not None
                and existing["reference_text"] is not None
                and reference != existing["reference_text"]
            )
        ):
            raise DuplicateCopy(
                "These exact bytes are already saved with a different title, declaration or "
                "reference text. Delete the saved copy first if you want to replace it."
            )
        if reference is not None and existing["reference_text"] is None:
            # Owner transcript for an image copy: filling an empty slot, not overwriting.
            conn.execute(
                "update topper_copy set reference_text = ? where id = ?", (reference, existing["id"])
            )
            existing = conn.execute(
                "select * from topper_copy where id = ?", (existing["id"],)
            ).fetchone()
        return _row_out(existing)
    now = _now()
    cur = conn.execute(
        "insert into topper_copy(title,kind,sha256,byte_size,content,reference_text,"
        "source_declaration,rights_attested_at,created_at) values (?,?,?,?,?,?,?,?,?)",
        (title, kind, digest, len(raw), raw, reference, body.source_declaration, now, now),
    )
    row = conn.execute("select * from topper_copy where id = ?", (cur.lastrowid,)).fetchone()
    return _row_out(row)


def list_copies(conn: sqlite3.Connection, attempt_id: int | None = None) -> CopyList:
    rows = conn.execute(
        "select id,title,kind,sha256,byte_size,reference_text is not null as has_reference_text,"
        "source_declaration,rights_attested_at,created_at from topper_copy order by id limit 200"
    ).fetchall()
    notes = {}
    if attempt_id is not None:
        notes = {
            r["copy_id"]: r["annotation"]
            for r in conn.execute(
                "select copy_id, annotation from topper_annotation where attempt_id = ?", (attempt_id,)
            )
        }
    return CopyList(copies=[_row_out(r, notes.get(r["id"])) for r in rows])


def get_file(conn: sqlite3.Connection, copy_id: int) -> tuple[bytes, str, str]:
    row = conn.execute("select title,kind,content from topper_copy where id = ?", (copy_id,)).fetchone()
    if row is None:
        raise KeyError(copy_id)
    return bytes(row["content"]), _MEDIA[row["kind"]], row["title"]


def delete_copy(conn: sqlite3.Connection, copy_id: int) -> None:
    if conn.execute("delete from topper_copy where id = ?", (copy_id,)).rowcount == 0:
        raise KeyError(copy_id)


def _paragraphs(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n", text.replace("\r\n", "\n")) if p.strip()]


def _word_ops(mine: str, reference: str) -> list[WordOp]:
    a, b = mine.split(), reference.split()
    # Match on punctuation/case-insensitive keys; display the original words.
    key = lambda w: w.strip(".,;:!?()[]{}\"'").lower()  # noqa: E731
    matcher = difflib.SequenceMatcher(a=[key(w) for w in a], b=[key(w) for w in b], autojunk=False)
    ops = []
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            ops.append(WordOp(op="equal", text=" ".join(a[i1:i2])))
        elif tag == "delete":
            ops.append(WordOp(op="delete", text=" ".join(a[i1:i2])))
        elif tag == "insert":
            ops.append(WordOp(op="insert", text=" ".join(b[j1:j2])))
        else:
            ops.append(WordOp(op="replace", text=" ".join(a[i1:i2]) + " → " + " ".join(b[j1:j2])))
    return [o for o in ops if o.text]


def diff(conn: sqlite3.Connection, copy_id: int, body: DiffIn) -> DiffOut:
    copy = conn.execute("select * from topper_copy where id = ?", (copy_id,)).fetchone()
    if copy is None:
        raise KeyError(copy_id)
    attempt = conn.execute(
        "select answer, revision, status from mains_attempt where id = ?", (body.attempt_id,)
    ).fetchone()
    if attempt is None:
        raise KeyError(body.attempt_id)
    if attempt["status"] != "submitted":
        raise NoReferenceText("Submit the answer before comparing it.")
    if not copy["reference_text"]:
        raise NoReferenceText(
            "This copy has no diffable text yet. Add your own transcript, or read this copy "
            "with local OCR and save the corrected text; the app does not verify it."
        )
    mine, reference = _paragraphs(attempt["answer"]), _paragraphs(copy["reference_text"])
    paragraphs: list[ParagraphDiff] = []
    matcher = difflib.SequenceMatcher(a=mine, b=reference, autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                paragraphs.append(
                    ParagraphDiff(
                        status="same",
                        mine=mine[i1 + k],
                        reference=reference[j1 + k],
                        word_ops=_word_ops(mine[i1 + k], reference[j1 + k]),
                    )
                )
        elif tag == "delete":
            paragraphs += [
                ParagraphDiff(status="only_mine", mine=p, reference="", word_ops=_word_ops(p, ""))
                for p in mine[i1:i2]
            ]
        elif tag == "insert":
            paragraphs += [
                ParagraphDiff(status="only_reference", mine="", reference=p, word_ops=_word_ops("", p))
                for p in reference[j1:j2]
            ]
        else:  # replace: pair in order, leftovers are one-sided
            paired = min(i2 - i1, j2 - j1)
            for k in range(paired):
                paragraphs.append(
                    ParagraphDiff(
                        status="changed",
                        mine=mine[i1 + k],
                        reference=reference[j1 + k],
                        word_ops=_word_ops(mine[i1 + k], reference[j1 + k]),
                    )
                )
            paragraphs += [
                ParagraphDiff(status="only_mine", mine=p, reference="", word_ops=_word_ops(p, ""))
                for p in mine[i1 + paired : i2]
            ]
            paragraphs += [
                ParagraphDiff(status="only_reference", mine="", reference=p, word_ops=_word_ops("", p))
                for p in reference[j1 + paired : j2]
            ]
    counts = {
        "mine_paragraphs": len(mine),
        "reference_paragraphs": len(reference),
        "mine_words": sum(len(p.split()) for p in mine),
        "reference_words": sum(len(p.split()) for p in reference),
        "mine_only_words": sum(
            len(o.text.split(" → ")[0].split())
            for p in paragraphs
            for o in p.word_ops
            if o.op in ("delete", "replace")
        ),
        "reference_only_words": sum(
            len(o.text.split(" → ")[-1].split())
            for p in paragraphs
            for o in p.word_ops
            if o.op in ("insert", "replace")
        ),
    }
    return DiffOut(
        copy_id=copy_id,
        attempt_id=body.attempt_id,
        attempt_revision=attempt["revision"],
        paragraphs=paragraphs,
        counts=counts,
    )


def save_annotation(conn: sqlite3.Connection, copy_id: int, body: AnnotationIn) -> TopperAnnotationOut:
    if not conn.execute("select 1 from topper_copy where id = ?", (copy_id,)).fetchone():
        raise KeyError(copy_id)
    if not conn.execute("select 1 from mains_attempt where id = ?", (body.attempt_id,)).fetchone():
        raise KeyError(body.attempt_id)
    text = body.annotation.strip()
    if not text:
        raise TopperError("Write an annotation first.")
    now = _now()
    conn.execute(
        "insert into topper_annotation(copy_id,attempt_id,annotation,updated_at) values (?,?,?,?) "
        "on conflict(copy_id,attempt_id) do update set annotation=excluded.annotation, "
        "updated_at=excluded.updated_at",
        (copy_id, body.attempt_id, text, now),
    )
    return TopperAnnotationOut(copy_id=copy_id, attempt_id=body.attempt_id, annotation=text, updated_at=now)


def ocr_text_for_copy(conn: sqlite3.Connection, copy_id: int) -> OcrSuggestionOut:
    """Local OCR machine suggestion for one saved copy; persists nothing.

    PDFs go through the bounded OCR preview; PNG/JPEG bytes are written to a
    temporary file for the single-block image reader under the same OCR
    lease, with a bounded timeout. The owner must correct the suggestion and
    explicitly save it via :func:`save_reference_text` before it can diff.
    """
    row = conn.execute("select kind, content from topper_copy where id = ?", (copy_id,)).fetchone()
    if row is None:
        raise KeyError(copy_id)
    raw = bytes(row["content"])
    if row["kind"] == "pdf":
        text = ocr.preview(raw).text
    else:
        suffix = ".png" if row["kind"] == "png" else ".jpg"
        with ocr.preview_lease(), tempfile.TemporaryDirectory(prefix="jarvis-topper-ocr-") as directory:
            path = Path(directory) / f"copy{suffix}"
            path.write_bytes(raw)
            text = ocr.recognise(path, single_block=True, timeout=25).text
    cleaned = _clean_text(text)
    if cleaned is None:
        raise TopperError("Local OCR could not read any text from this copy.")
    return OcrSuggestionOut(copy_id=copy_id, text=cleaned)


def save_reference_text(conn: sqlite3.Connection, copy_id: int, body: ReferenceTextIn) -> CopyOut:
    """Persist owner-corrected reference text; only on explicit confirm."""
    cleaned = _clean_text(body.reference_text)
    if cleaned is None:
        raise TopperError("Write the corrected reference text first.")
    if (
        conn.execute(
            "update topper_copy set reference_text = ? where id = ?", (cleaned, copy_id)
        ).rowcount
        == 0
    ):
        raise KeyError(copy_id)
    row = conn.execute(
        "select id,title,kind,sha256,byte_size,reference_text is not null as has_reference_text,"
        "source_declaration,rights_attested_at,created_at from topper_copy where id = ?",
        (copy_id,),
    ).fetchone()
    return _row_out(row)
