"""Private whole-indexed-paragraph annotations, not PDF geometry or model output."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.library.source_proof import verify_exact_chunks

MAX_NOTE = 1000
MAX_PASSAGE = 900


class AnnotationConflict(ValueError):
    """The requested source or annotation version is no longer current."""


def _note(note: str, confirmed: bool) -> None:
    if confirmed is not True:
        raise ValueError("Explicit owner confirmation is required.")
    if not isinstance(note, str) or len(note) > MAX_NOTE or "\x00" in note:
        raise ValueError("Provide a note of at most 1000 characters.")
    try:
        note.encode("utf-8")
    except UnicodeError as exc:
        raise ValueError("Note must be valid Unicode.") from exc


def _version(version: int, confirmed: bool) -> None:
    if confirmed is not True or type(version) is not int or version < 1:
        raise ValueError("Explicit owner confirmation and a positive version are required.")


def preview(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> dict:
    row = conn.execute(
        "select c.*,d.sha256,d.path,d.kind,d.scanned from chunk c join document d "
        "on d.id=c.document_id where c.document_id=? and c.id=?",
        (doc_id, chunk_id),
    ).fetchone()
    if row is None:
        raise KeyError(chunk_id)
    source = dict(row)
    quote = source["text"]
    if not 0 < len(quote) <= MAX_PASSAGE or not quote.strip() or not verify_exact_chunks([source]):
        raise AnnotationConflict("The exact PDF edition and indexed paragraph could not be confirmed.")
    return verified_identity(source)


def verified_identity(source: dict) -> dict:
    """Identity of a passage after exact local source proof."""
    return indexed_identity(source)


def indexed_identity(source: dict) -> dict:
    """Bind index metadata and text only; this is not a check of the PDF bytes."""
    identity = {
        "document_id": source["document_id"],
        "chunk_id": source["id"],
        "book_sha256": source["sha256"],
        "page": source["page"],
        "ordinal": source["ordinal"],
        "char_start": source["char_start"],
        "char_end": source["char_end"],
        "quote": source["text"],
    }
    digest = hashlib.sha256(
        json.dumps(identity, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return {**identity, "source_digest": digest}


def _row(conn: sqlite3.Connection, annotation_id: str) -> dict:
    row = conn.execute(
        "select a.*,c.document_id from paragraph_annotation a join chunk c on c.id=a.chunk_id where a.id=?",
        (annotation_id,),
    ).fetchone()
    if row is None:
        raise KeyError(annotation_id)
    return dict(row)


def _verified(conn: sqlite3.Connection, row: dict) -> dict:
    source = preview(conn, row["document_id"], row["chunk_id"])
    if source["source_digest"] != row["source_digest"]:
        raise AnnotationConflict("The saved annotation refers to a different indexed source.")
    return {**row, **source}


def read(conn: sqlite3.Connection, annotation_id: str) -> dict:
    return _verified(conn, _row(conn, annotation_id))


def create(
    conn: sqlite3.Connection, doc_id: int, chunk_id: int, source_digest: str, note: str, *, confirmed: bool
) -> dict:
    _note(note, confirmed)
    with transaction(conn):
        source = preview(conn, doc_id, chunk_id)
        if source_digest != source["source_digest"]:
            raise AnnotationConflict("The selected paragraph changed. Review it again.")
        if conn.execute("select 1 from paragraph_annotation where chunk_id=?", (chunk_id,)).fetchone():
            raise AnnotationConflict("This paragraph already has an annotation.")
        identifier = uuid4().hex
        now = datetime.now(UTC).isoformat()
        conn.execute(
            "insert into paragraph_annotation(id,chunk_id,source_digest,note,created_at,updated_at) "
            "values (?,?,?,?,?,?)",
            (identifier, chunk_id, source_digest, note, now, now),
        )
        return {**_row(conn, identifier), **source}


def management(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> dict | None:
    """Allow explicit deletion even when a source is unverifiable; disclose no private note."""
    row = conn.execute(
        "select a.id,a.version from paragraph_annotation a join chunk c on c.id=a.chunk_id "
        "where c.document_id=? and c.id=?",
        (doc_id, chunk_id),
    ).fetchone()
    return dict(row) if row is not None else None


def update(conn: sqlite3.Connection, annotation_id: str, version: int, note: str, *, confirmed: bool) -> dict:
    _note(note, confirmed)
    _version(version, confirmed)
    with transaction(conn):
        row = _row(conn, annotation_id)
        if row["version"] != version:
            raise AnnotationConflict("Annotation changed. Refresh before editing.")
        source = _verified(conn, row)
        now = datetime.now(UTC).isoformat()
        conn.execute(
            "update paragraph_annotation set note=?,updated_at=?,version=version+1 where id=?",
            (note, now, annotation_id),
        )
        return {**source, "note": note, "updated_at": now, "version": version + 1}


def remove(conn: sqlite3.Connection, annotation_id: str, version: int, *, confirmed: bool) -> bool:
    _version(version, confirmed)
    with transaction(conn):
        row = _row(conn, annotation_id)
        if row["version"] != version:
            raise AnnotationConflict("Annotation changed. Refresh before deleting.")
        conn.execute("delete from paragraph_annotation where id=?", (annotation_id,))
        return True


def notes_of(conn: sqlite3.Connection, doc_id: int, page: int | None = None) -> tuple[list[dict], int]:
    """Verified annotations of a page or a whole book, and how many cannot be verified and stay hidden.

    The PDF is read once, however many annotations there are.
    """
    rows = [
        dict(row)
        for row in conn.execute(
            "select c.*,d.sha256,d.path,d.kind,d.scanned,a.id as annotation_id,a.note,a.version,"
            "a.source_digest as saved_digest from paragraph_annotation a join chunk c on c.id=a.chunk_id "
            "join document d on d.id=c.document_id where c.document_id=? and (? is null or c.page=?) "
            "order by c.page,c.ordinal",
            (doc_id, page, page),
        )
    ]
    if not rows or not verify_exact_chunks(rows):
        return [], len(rows)
    out = []
    for row in rows:
        source = verified_identity(row)
        if source["source_digest"] == row["saved_digest"]:
            out.append({**source, "id": row["annotation_id"], "note": row["note"], "version": row["version"]})
    return out, len(rows) - len(out)
