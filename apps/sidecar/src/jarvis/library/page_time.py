"""Time per PDF page, as reported by the reader while the page is visible and in use."""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Callable
from datetime import UTC, datetime

from jarvis.library.service import LibraryError, get_document

MAX_REPORT_MS = 120_000
SLACK_MS = 2_000  # reports may arrive a little closer together than they were measured


class PageClock:
    """Never credits more time than has passed since the last report, for all books together.

    A repeated report (its answer was lost) or two windows therefore cannot count the same minutes twice.
    """

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self._now = now
        self._last: float | None = None

    def allow(self, ms: int) -> int:
        """Time that may be credited now. Call `credited` once it is stored."""
        limit = MAX_REPORT_MS
        if self._last is not None:
            limit = min(limit, int((self._now() - self._last) * 1000) + SLACK_MS)
        return max(0, min(ms, limit))

    def credited(self) -> None:
        self._last = self._now()


def add(conn: sqlite3.Connection, clock: PageClock, doc_id: int, page: int, ms: int) -> int:
    doc = get_document(conn, doc_id)
    if doc is None:
        raise KeyError(doc_id)
    if not 1 <= page <= (doc["page_count"] or 0):
        raise LibraryError("This page is outside the book.")
    credit = clock.allow(ms)
    if credit:
        conn.execute(
            "insert into reader_page_time(document_id,page,ms,updated_at) values (?,?,?,?) "
            "on conflict(document_id,page) do update set ms=ms+excluded.ms,updated_at=excluded.updated_at",
            (doc_id, page, credit, datetime.now(UTC).isoformat()),
        )
        clock.credited()
    return credit


def strip(conn: sqlite3.Connection, doc_id: int) -> dict:
    """Seconds and number of marks of every page that has any."""
    doc = get_document(conn, doc_id)
    if doc is None:
        raise KeyError(doc_id)
    pages: dict[int, dict] = {}

    def entry(page: int) -> dict:
        return pages.setdefault(page, {"page": page, "seconds": 0, "marks": 0})

    for row in conn.execute("select page,ms from reader_page_time where document_id=?", (doc_id,)):
        entry(row["page"])["seconds"] = round(row["ms"] / 1000)
    for row in conn.execute(
        "select page,count(*) as n from (select page from reader_highlight where document_id=? union all "
        "select c.page from paragraph_annotation a join chunk c on c.id=a.chunk_id where c.document_id=?) "
        "group by page",
        (doc_id, doc_id),
    ):
        entry(row["page"])["marks"] = row["n"]
    return {"page_count": doc["page_count"] or 0, "pages": [pages[p] for p in sorted(pages)]}
