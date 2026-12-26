"""Narrow exact completed-session range receipt. Historical sessions are not retrofitted."""

from __future__ import annotations

import hashlib
import json
import sqlite3

from jarvis.library.extract import ExtractError, chunk_text, extract_selected_pages
from jarvis.library.source_proof import _verified_bytes, local_source_path

PREFIX = "session_flashcard_range_v2:"
PREFIX_V1 = "session_flashcard_range_v1:"
# V2 widens the bounded exact-page check so long readings still get a receipt;
# every page is still re-extracted and compared span for span. V1 receipts
# (captured under the old 12-page / 64-chunk bound) still verify.
MAX_PAGES = 48
MAX_CHUNKS = 256
# The reader PYQ range (specs/reader-marks.feature) keeps its own bound; the
# wider session receipt above must not silently widen it.
READER_MAX_PAGES = 12
READER_MAX_CHUNKS = 64
MAX_BYTES = 32 * 1024 * 1024


class RangeUnavailable(ValueError):
    """Only the optional range-bound flashcard lane is unavailable."""


def _digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


def checked_range(
    conn: sqlite3.Connection, session_id: int, *, version: int = 2
) -> tuple[dict, list[dict], str]:
    session = conn.execute("select * from study_session where id=?", (session_id,)).fetchone()
    if session is None:
        raise KeyError(session_id)
    record = dict(session)
    if record["status"] not in ("gate", "done") or not record["ended_at"]:
        raise RangeUnavailable("Only a closed reading range can be checked.")
    doc = conn.execute("select * from document where id=?", (record["document_id"],)).fetchone()
    if doc is None or doc["kind"] != "pdf" or doc["scanned"]:
        raise RangeUnavailable("The exact local reading edition is unavailable.")
    start = conn.execute("select * from chunk where id=?", (record["start_chunk_id"],)).fetchone()
    end = conn.execute("select * from chunk where id=?", (record["end_chunk_id"],)).fetchone()
    if start is None or end is None or any(row["document_id"] != doc["id"] for row in (start, end)):
        raise RangeUnavailable("The original reading bookmarks are unavailable.")
    first, last = (start["page"], start["ordinal"]), (end["page"], end["ordinal"])
    if (
        not all(type(value) is int for value in (*first, *last))
        or first[0] < 1
        or first[1] < 0
        or last[1] < 0
        or first > last
        or last[0] - first[0] + 1 > MAX_PAGES
    ):
        raise RangeUnavailable("The reading range exceeds the bounded exact-page check.")
    rows = [
        dict(row)
        for row in conn.execute(
            "select c.*,d.sha256 from chunk c join document d on d.id=c.document_id "
            "where c.document_id=? and (c.page,c.ordinal)>=(?,?) and (c.page,c.ordinal)<=(?,?) "
            "order by c.page,c.ordinal limit ?",
            (doc["id"], *first, *last, MAX_CHUNKS + 1),
        )
    ]
    if not rows or len(rows) > MAX_CHUNKS or rows[0]["id"] != start["id"] or rows[-1]["id"] != end["id"]:
        raise RangeUnavailable("The indexed reading range is incomplete or too large.")
    _check_complete(doc, rows, first, last)
    receipt = _digest(
        [
            f"session-flashcard-range-v{version}",
            session_id,
            doc["id"],
            doc["sha256"],
            record["started_at"],
            record["ended_at"],
            record["start_chunk_id"],
            record["end_chunk_id"],
            [
                [r["id"], r["page"], r["ordinal"], r["char_start"], r["char_end"], _digest(r["text"])]
                for r in rows
            ],
        ]
    )
    return record, rows, receipt


def checked_pages(conn: sqlite3.Connection, doc_id: int, sha: str, start: int, end: int) -> list[dict]:
    """Check every indexed paragraph in explicitly selected whole pages of a loaded edition."""
    if end < start or start < 1 or end - start + 1 > READER_MAX_PAGES:
        raise RangeUnavailable("Choose at most 12 consecutive pages.")
    doc = conn.execute("select * from document where id=?", (doc_id,)).fetchone()
    if doc is None:
        raise KeyError(doc_id)
    if doc["kind"] != "pdf" or doc["scanned"] or doc["sha256"] != sha:
        raise RangeUnavailable("The loaded reading edition is unavailable.")
    rows = [
        dict(row)
        for row in conn.execute(
            "select c.*,d.sha256 from chunk c join document d on d.id=c.document_id "
            "where c.document_id=? and c.page between ? and ? order by c.page,c.ordinal limit ?",
            (doc_id, start, end, READER_MAX_CHUNKS + 1),
        )
    ]
    if not rows or len(rows) > READER_MAX_CHUNKS:
        raise RangeUnavailable("The indexed reading range is incomplete or too large.")
    _check_complete(doc, rows, (start, 0), (end, READER_MAX_CHUNKS), max_chunks=READER_MAX_CHUNKS)
    return rows


def _check_complete(
    doc: sqlite3.Row,
    rows: list[dict],
    first: tuple[int, int],
    last: tuple[int, int],
    *,
    max_chunks: int = MAX_CHUNKS,
) -> None:
    # Re-extract every page of the recorded range, not only pages with retained
    # chunk rows. Even a missing whole interior page must fail closed.
    try:
        local_source_path(doc["path"], canonical=True)
        content = _verified_bytes(doc["path"], doc["sha256"], MAX_BYTES)
        pages = extract_selected_pages(content, set(range(first[0], last[0] + 1)))
        if set(pages) != set(range(first[0], last[0] + 1)):
            raise RangeUnavailable("A selected page is unavailable.")
        expected = []
        for number, text in sorted(pages.items()):
            chunks = chunk_text(text)
            if not chunks:
                raise RangeUnavailable("A page in the recorded range has no checked readable text.")
            for ordinal, (char_start, char_end, quote) in enumerate(chunks):
                if first <= (number, ordinal) <= last:
                    expected.append((number, ordinal, char_start, char_end, quote))
                    if len(expected) > max_chunks:
                        raise RangeUnavailable("The reading range exceeds the bounded paragraph check.")
    except (OSError, ExtractError, ValueError, TypeError, KeyError, RuntimeError) as exc:
        raise RangeUnavailable("The exact local PDF reading range could not be checked.") from exc
    observed = [(r["page"], r["ordinal"], r["char_start"], r["char_end"], r["text"]) for r in rows]
    if expected != observed:
        raise RangeUnavailable("The indexed paragraphs do not match the complete original bookmarked range.")


def capture_end(conn: sqlite3.Connection, session_id: int) -> None:
    """Call only at actual end bookmark, within that state transaction."""
    if not conn.in_transaction:
        raise RuntimeError("Session range capture requires a transaction.")
    try:
        record, _, digest = checked_range(conn, session_id)
    except RangeUnavailable:
        return  # optional local proof never blocks ordinary reading/gate
    if record["status"] != "gate":
        raise RuntimeError("Range receipt capture is only valid at session end.")
    conn.execute(
        "insert or ignore into setting(key,value_json) values (?,?)",
        (f"{PREFIX}{session_id}", json.dumps(digest)),
    )


def verify_done_range(conn: sqlite3.Connection, session_id: int) -> tuple[dict, list[dict], str]:
    session = conn.execute("select status from study_session where id=?", (session_id,)).fetchone()
    if session is None:
        raise KeyError(session_id)
    if (
        session["status"] != "done"
        or not conn.execute(
            "select 1 from gate_result where session_id=? and skipped=0", (session_id,)
        ).fetchone()
    ):
        raise RangeUnavailable("Complete the reading session and its non-skipped recall gate first.")
    row = conn.execute("select value_json from setting where key=?", (f"{PREFIX}{session_id}",)).fetchone()
    version = 2
    if row is None:
        row = conn.execute(
            "select value_json from setting where key=?", (f"{PREFIX_V1}{session_id}",)
        ).fetchone()
        version = 1
    if row is None:
        raise RangeUnavailable("No verified range receipt was captured at this session's end.")
    record, chunks, digest = checked_range(conn, session_id, version=version)
    if row["value_json"] != json.dumps(digest):
        raise RangeUnavailable("The original reading range receipt no longer matches.")
    return record, chunks, digest
