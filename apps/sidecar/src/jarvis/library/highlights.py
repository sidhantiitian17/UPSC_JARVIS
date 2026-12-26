"""Highlights on freely selected text, proved against the exact page of the imported PDF.

The reader selects in the PDF.js text layer, while the index reads pages with PDFium. Both agree on the
characters but not on spaces, line-end hyphens or ligatures, so words are matched in a folded form that
ignores those. `fold` has a twin in the renderer (`reader/text-marks.ts`): change them together.
"""

from __future__ import annotations

import sqlite3
import unicodedata
from datetime import UTC, datetime
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.library.service import LibraryError, get_document, indexed_pdf

MAX_QUOTE = 4000
MAX_NOTE = 1000
MAX_PER_PAGE = 200
_HYPHENS = "-\u2010\u2011\ufffe"


class HighlightConflict(ValueError):
    """The words, the edition or the version is not the current one; the message is safe to show."""


def fold(text: str) -> tuple[str, list[int]]:
    """Comparable characters, and for each of them its index in `text`."""
    out: list[str] = []
    at: list[int] = []
    for index, raw in enumerate(text):
        for char in unicodedata.normalize("NFKC", raw):
            if char.isspace() or char in _HYPHENS or unicodedata.category(char) in ("Cc", "Cf"):
                continue
            out.append(char)
            at.append(index)
    return "".join(out), at


def locate(page_text: str, quote: str, occurrence: int) -> tuple[int, int] | None:
    """Span of the nth (from 0) place where these words stand on the page."""
    words, _ = fold(quote)
    if not words:
        return None
    haystack, at = fold(page_text)
    start = haystack.find(words)
    while start >= 0 and occurrence > 0:
        start = haystack.find(words, start + 1)
        occurrence -= 1
    if start < 0:
        return None
    return at[start], at[start + len(words) - 1] + 1


def _document(conn: sqlite3.Connection, doc_id: int, book_sha256: str) -> dict:
    doc = get_document(conn, doc_id)
    if doc is None:
        raise KeyError(doc_id)
    if doc["sha256"] != book_sha256:
        raise HighlightConflict("The open PDF is another edition than the one in your library.")
    return doc


def _check_note(note: str) -> None:
    if len(note) > MAX_NOTE or "\x00" in note:
        raise HighlightConflict("Use a note of at most 1000 characters.")


def _row(conn: sqlite3.Connection, doc_id: int, highlight_id: str) -> dict:
    row = conn.execute(
        "select * from reader_highlight where id=? and document_id=?", (highlight_id, doc_id)
    ).fetchone()
    if row is None:
        raise KeyError(highlight_id)
    return dict(row)


def on_page(conn: sqlite3.Connection, doc_id: int, page: int, book_sha256: str) -> list[dict]:
    """Only for a reader that has this exact edition open."""
    _document(conn, doc_id, book_sha256)
    return [
        dict(row)
        for row in conn.execute(
            "select * from reader_highlight where document_id=? and page=? order by char_start,char_end",
            (doc_id, page),
        )
    ]


def of_book(conn: sqlite3.Connection, doc_id: int) -> list[dict]:
    return [dict(r) for r in conn.execute("select * from reader_highlight where document_id=?", (doc_id,))]


def exact_words(
    conn: sqlite3.Connection, doc_id: int, *, book_sha256: str, page: int, quote: str, occurrence: int
) -> tuple[int, int, str]:
    """Where the selected words stand on that page of the imported PDF, and the words themselves there."""
    doc = _document(conn, doc_id, book_sha256)
    if doc["scanned"]:
        raise HighlightConflict("Highlights need a PDF with its own text. This book's text comes from OCR.")
    try:
        text = extract_selected_pages(indexed_pdf(doc, include_bytes=True) or b"", {page})[page]
    except LibraryError as error:
        raise HighlightConflict(str(error)) from error
    except ExtractError as error:
        raise HighlightConflict("This page could not be read from the PDF.") from error
    span = locate(text, quote, occurrence)
    if span is None:
        raise HighlightConflict("These words were not found in the text of this PDF page.")
    exact = text[span[0] : span[1]]
    if len(exact) > MAX_QUOTE:
        raise HighlightConflict("Select a shorter passage.")
    return *span, exact


def create(
    conn: sqlite3.Connection,
    doc_id: int,
    *,
    book_sha256: str,
    page: int,
    quote: str,
    occurrence: int,
    note: str,
) -> dict:
    _check_note(note)
    start, end, exact = exact_words(
        conn, doc_id, book_sha256=book_sha256, page=page, quote=quote, occurrence=occurrence
    )
    now = datetime.now(UTC).isoformat()
    highlight_id = uuid4().hex
    with transaction(conn):
        _document(conn, doc_id, book_sha256)
        count = conn.execute(
            "select count(*) from reader_highlight where document_id=? and page=?", (doc_id, page)
        ).fetchone()[0]
        if count >= MAX_PER_PAGE:
            raise HighlightConflict(f"A page can hold {MAX_PER_PAGE} highlights.")
        try:
            conn.execute(
                "insert into reader_highlight(id,document_id,page,char_start,char_end,occurrence,quote,note,"
                "created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
                (highlight_id, doc_id, page, start, end, occurrence, exact, note, now, now),
            )
        except sqlite3.IntegrityError as error:
            raise HighlightConflict("These words are already highlighted.") from error
        return _row(conn, doc_id, highlight_id)


def _current(conn: sqlite3.Connection, doc_id: int, highlight_id: str, version: int) -> None:
    if _row(conn, doc_id, highlight_id)["version"] != version:
        raise HighlightConflict("This highlight was changed elsewhere. Reload the page's highlights first.")


def update_note(conn: sqlite3.Connection, doc_id: int, highlight_id: str, version: int, note: str) -> dict:
    _check_note(note)
    with transaction(conn):
        _current(conn, doc_id, highlight_id, version)
        conn.execute(
            "update reader_highlight set note=?,updated_at=?,version=version+1 where id=?",
            (note, datetime.now(UTC).isoformat(), highlight_id),
        )
        return _row(conn, doc_id, highlight_id)


def remove(conn: sqlite3.Connection, doc_id: int, highlight_id: str, version: int) -> None:
    with transaction(conn):
        _current(conn, doc_id, highlight_id, version)
        conn.execute("delete from reader_highlight where id=?", (highlight_id,))
