"""Library: add PDFs (sha256 dedupe), store page chunks with offsets, full-text search (FTS5)."""

from __future__ import annotations

import hashlib
import os
import re
import sqlite3
import stat
from datetime import UTC, datetime
from pathlib import Path

from jarvis.library import ocr_book
from jarvis.library.extract import ExtractError, chunk_text, extract_pages

SCANNED_MIN_CHARS_PER_PAGE = 25


class LibraryError(ValueError):
    """The file cannot be added; the message is safe to show to the owner."""


class IndexedPdfMissing(LibraryError):
    """The indexed file is no longer readable."""


class IndexedPdfChanged(LibraryError):
    """The current file differs from the edition indexed by the library."""


def _bounded_pdf(path: Path, max_bytes: int, include_bytes: bool) -> tuple[str, bytes | None]:
    """One bounded regular-file descriptor; do not follow a replaced FIFO."""
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or not 5 <= before.st_size <= max_bytes:
        raise IndexedPdfChanged("Local PDF exceeds the bounded edition check or is not a regular file.")
    flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    flags |= getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if (
            not stat.S_ISREG(info.st_mode)
            or not 5 <= info.st_size <= max_bytes
            or (info.st_dev, info.st_ino) != (before.st_dev, before.st_ino)
        ):
            raise IndexedPdfChanged("Local PDF exceeds the bounded edition check or is not a regular file.")
        sha = hashlib.sha256()
        content = bytearray() if include_bytes else None
        total = 0
        while block := file.read(min(1 << 20, max_bytes - total + 1)):
            if total == 0 and not block.startswith(b"%PDF-"):
                raise IndexedPdfChanged("Selected local file is not a PDF edition.")
            total += len(block)
            if total > max_bytes:
                raise IndexedPdfChanged("Local PDF exceeds the bounded edition check.")
            sha.update(block)
            if content is not None:
                content.extend(block)
        final = os.fstat(file.fileno())
        if (total, final.st_size, final.st_mtime_ns, final.st_ctime_ns) != (
            info.st_size,
            info.st_size,
            info.st_mtime_ns,
            info.st_ctime_ns,
        ):
            raise IndexedPdfChanged("Selected local PDF changed during edition verification.")
        return sha.hexdigest(), bytes(content) if content is not None else None


def indexed_pdf(doc: dict, *, include_bytes: bool = False, max_bytes: int | None = None) -> bytes | None:
    """Verify the imported edition; if serving a PDF, hash the same buffer we serve."""
    path = Path(doc["path"])
    try:
        if not path.is_file():
            raise FileNotFoundError(path)
        if max_bytes is not None:
            digest, content = _bounded_pdf(path, max_bytes, include_bytes)
        else:
            with path.open("rb") as file:
                content = file.read() if include_bytes else None
                digest = (
                    hashlib.sha256(content) if content is not None else hashlib.file_digest(file, "sha256")
                ).hexdigest()
    except FileNotFoundError as e:
        raise IndexedPdfMissing(
            "The PDF file has been moved or deleted. Restore it to its original location."
        ) from e
    except OSError as e:
        raise IndexedPdfMissing("The PDF cannot be read. Check the file permissions.") from e
    if digest != doc["sha256"]:
        raise IndexedPdfChanged("This PDF changed since it was added. Add the new version to the library.")
    return content


def _doc_row(conn: sqlite3.Connection, doc_id: int) -> dict:
    r = conn.execute(
        "select d.*, (select count(*) from chunk c where c.document_id = d.id) as chunks "
        "from document d where d.id = ?",
        (doc_id,),
    ).fetchone()
    return {**dict(r), "scanned": bool(r["scanned"])}


def list_documents(conn: sqlite3.Connection) -> list[dict]:
    ids = [r["id"] for r in conn.execute("select id from document order by id")]
    return [_doc_row(conn, i) for i in ids]


def get_document(conn: sqlite3.Connection, doc_id: int) -> dict | None:
    if not conn.execute("select 1 from document where id = ?", (doc_id,)).fetchone():
        return None
    return _doc_row(conn, doc_id)


def read_pdf(path: Path, max_bytes: int | None = None) -> tuple[str, bytes]:
    """The digest and bytes of a PDF the owner wants in the library. Needs no database."""
    if not path.exists():
        raise LibraryError("That file does not exist.")
    if not path.is_file():
        raise LibraryError("That path is a folder, not a PDF file.")
    if path.suffix.lower() != ".pdf":
        raise LibraryError("Only PDF files can be added.")
    if max_bytes is not None and path.stat().st_size > max_bytes:
        raise LibraryError(f"This PDF is larger than {max_bytes >> 20} MB. Add it with Add PDF instead.")
    content = path.read_bytes()
    return hashlib.sha256(content).hexdigest(), content


def known_pdf(conn: sqlite3.Connection, digest: str, path: Path) -> dict | None:
    """The book with these exact bytes. If its own file is gone, the book now opens from `path`."""
    existing = conn.execute("select id, path from document where sha256 = ?", (digest,)).fetchone()
    if existing is None:
        return None
    moved = not os.path.isfile(existing["path"])
    if moved:
        conn.execute("update document set path = ? where id = ?", (str(path), existing["id"]))
    return {**_doc_row(conn, existing["id"]), "moved": moved}


def store_pdf(conn: sqlite3.Connection, path: Path, digest: str, pages: list[str]) -> dict:
    text_chars = sum(len(re.sub(r"\s", "", p)) for p in pages)
    scanned = len(pages) == 0 or text_chars < SCANNED_MIN_CHARS_PER_PAGE * len(pages)
    warning = (
        "This looks like a scanned PDF (no readable text). You can open it to read. You can also make it "
        "searchable; until then it cannot be searched, tagged or used for recall questions."
        if scanned
        else None
    )

    conn.execute("begin")
    try:
        cur = conn.execute(
            "insert into document(sha256,path,title,kind,page_count,scanned,added_at) values (?,?,?,?,?,?,?)",
            (digest, str(path), path.stem, "pdf", len(pages), int(scanned), datetime.now(UTC).isoformat()),
        )
        doc_id = cur.lastrowid
        if not scanned:
            for page_no, text in enumerate(pages, start=1):
                for ordinal, (start, end, body) in enumerate(chunk_text(text)):
                    conn.execute(
                        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) "
                        "values (?,?,?,?,?,?)",
                        (doc_id, page_no, ordinal, body, start, end),
                    )
        conn.execute("commit")
    except Exception:
        conn.execute("rollback")
        raise
    return {**_doc_row(conn, doc_id), "duplicate": False, "warning": warning}


def add_pdf(conn: sqlite3.Connection, path: Path, *, expected_sha256: str | None = None) -> dict:
    path = Path(path)
    try:
        digest, content = read_pdf(path)
    except OSError as e:
        raise LibraryError("That PDF could not be read. Check that the file is still accessible.") from e
    changed = "That PDF changed since the book was removed. Use Add PDF to add the new version."
    if expected_sha256 is not None and digest != expected_sha256:
        raise LibraryError(changed)
    if known := known_pdf(conn, digest, path):
        note = "The file had moved. This book now opens from its new place." if known["moved"] else None
        return {**known, "duplicate": True, "warning": note}
    try:
        pages = extract_pages(content)
    except ExtractError as e:
        raise LibraryError(f"This PDF could not be read: {e}") from e
    # Extract only the verified snapshot. Detect replacement during extraction before writing.
    if expected_sha256 is not None:
        try:
            if read_pdf(path)[0] != expected_sha256:
                raise LibraryError(changed)
        except OSError as exc:
            raise LibraryError("The PDF is no longer accessible.") from exc
    return store_pdf(conn, path, digest, pages)


def search(conn: sqlite3.Connection, query: str, limit: int = 20) -> list[dict]:
    tokens = re.findall(r"\w+", query, flags=re.UNICODE)
    if not tokens:
        return []
    fts = " OR ".join(f'"{t}"' for t in tokens)
    rows = conn.execute(
        "select c.id, c.document_id, c.page, c.ordinal, c.char_start, c.char_end, c.text "
        "from chunk_fts f join chunk c on c.id = f.rowid "
        "where chunk_fts match ? order by bm25(chunk_fts) limit ?",
        (fts, limit),
    ).fetchall()
    return ocr_book.mark(conn, [dict(r) for r in rows])


def set_position(conn: sqlite3.Connection, doc_id: int, page: int) -> dict:
    doc = get_document(conn, doc_id)
    if doc is None:
        raise KeyError(doc_id)
    if not 1 <= page <= (doc["page_count"] or 0):
        raise LibraryError(f"Page {page} is outside this document (1 to {doc['page_count']}).")
    conn.execute("update document set last_page = ? where id = ?", (page, doc_id))
    return _doc_row(conn, doc_id)


def page_chunks(conn: sqlite3.Connection, doc_id: int, page: int) -> list[dict]:
    rows = conn.execute(
        "select id, document_id, page, ordinal, text, char_start, char_end from chunk "
        "where document_id = ? and page = ? order by ordinal",
        (doc_id, page),
    ).fetchall()
    return ocr_book.mark(conn, [dict(r) for r in rows])
