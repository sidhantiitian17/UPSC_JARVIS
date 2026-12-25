"""OCR text of scanned books, stored as ordinary paragraphs plus one record per page.

The records live in `setting`, keyed by the book's sha256. A scanned book keeps `scanned = 1`: its
paragraphs are a machine reading, so features that promise an exact PDF quotation still refuse them.
Callers hold the app lock; writes run inside a transaction.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.extract import chunk_text
from jarvis.mains.ocr import OcrPage, OcrWord

JOB_PREFIX = "library_ocr_job_v1:"
PAGE_PREFIX = "library_ocr_page_v1:"
LOW_CONFIDENCE = 60.0
MAX_LOW_WORDS = 200
Languages = Literal["eng", "hin", "eng+hin"]
JobStatus = Literal["running", "paused", "done"]


class LowWord(BaseModel):
    start: int
    end: int
    confidence: float


class Job(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: JobStatus
    languages: Languages = "eng"
    message: str | None = None


class PageRecord(BaseModel):
    """`text` is the machine reading (None when there is none); `owner_text` wins over it."""

    model_config = ConfigDict(extra="forbid")
    failed: bool = False
    text: str | None = None
    confidence: float | None = None
    chunk_confidence: list[float | None] = []
    low_words: list[LowWord] = []
    owner_text: str | None = None
    # Every word with its box on the page image (pixels), for the searchable-PDF export.
    # Records written before this existed simply have none; the export falls back to page text.
    words: list[OcrWord] = []
    width: int = 0
    height: int = 0

    @property
    def source(self) -> Literal["ocr", "owner"]:
        return "ocr" if self.owner_text is None else "owner"

    @property
    def shown(self) -> str:
        return (self.text or "") if self.owner_text is None else self.owner_text


class BookOcr(BaseModel):
    document_id: int
    status: Literal["none", "running", "paused", "done"]
    languages: Languages | None = None
    page_count: int
    pages_done: int
    pages_failed: int
    confidence: float | None = Field(default=None, description="Average machine confidence, 0 to 100")
    message: str | None = None


class PageText(BaseModel):
    document_id: int
    page: int
    source: Literal["ocr", "owner"]
    text: str
    confidence: float | None = None
    low_words: list[LowWord]


def _page_key(sha: str, page: int) -> str:
    return f"{PAGE_PREFIX}{sha}:{page:05d}"


def _put(conn: sqlite3.Connection, key: str, value: BaseModel) -> None:
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (key, value.model_dump_json(exclude_defaults=True)),
    )


def _read(conn: sqlite3.Connection, key: str, model):
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    try:
        return None if row is None else model.model_validate_json(row[0])
    except ValueError:  # a damaged record is treated as absent and read again
        return None


def get_job(conn: sqlite3.Connection, sha: str) -> Job | None:
    return _read(conn, JOB_PREFIX + sha, Job)


def put_job(conn: sqlite3.Connection, sha: str, job: Job) -> None:
    _put(conn, JOB_PREFIX + sha, job)


def get_page(conn: sqlite3.Connection, sha: str, page: int) -> PageRecord | None:
    return _read(conn, _page_key(sha, page), PageRecord)


def running_book(conn: sqlite3.Connection) -> dict | None:
    """The oldest running book that is still in the library."""
    row = conn.execute(
        "select d.* from document d join setting s on s.key = ? || d.sha256 "
        "where d.scanned = 1 and json_extract(s.value_json, '$.status') = 'running' order by d.id limit 1",
        (JOB_PREFIX,),
    ).fetchone()
    return None if row is None else dict(row)


def _page_rows(conn: sqlite3.Connection, sha: str, columns: str) -> list[sqlite3.Row]:
    prefix = f"{PAGE_PREFIX}{sha}:"
    return conn.execute(
        f"select key, {columns} from setting where key >= ? and key < ? order by key",
        (prefix, prefix + "~"),
    ).fetchall()


def next_page(conn: sqlite3.Connection, doc: dict) -> int | None:
    have = {int(row["key"][-5:]) for row in _page_rows(conn, doc["sha256"], "1")}
    return next((page for page in range(1, (doc["page_count"] or 0) + 1) if page not in have), None)


def status(conn: sqlite3.Connection, doc: dict) -> BookOcr:
    job = get_job(conn, doc["sha256"])
    rows = _page_rows(
        conn,
        doc["sha256"],
        "coalesce(json_extract(value_json,'$.failed'),0) as failed, "
        "json_extract(value_json,'$.owner_text') is null as machine, "
        "json_extract(value_json,'$.confidence') as confidence",
    )
    failed = sum(1 for row in rows if row["failed"])
    scores = [row["confidence"] for row in rows if row["machine"] and row["confidence"] is not None]
    return BookOcr(
        document_id=doc["id"],
        status="none" if job is None else job.status,
        languages=None if job is None else job.languages,
        page_count=doc["page_count"] or 0,
        pages_done=len(rows) - failed,
        pages_failed=failed,
        confidence=round(sum(scores) / len(scores), 1) if scores else None,
        message=None if job is None else job.message,
    )


def _write_chunks(conn: sqlite3.Connection, doc_id: int, page: int, text: str) -> list[tuple]:
    """Replace a page's paragraphs in place, so bookmarks on them are not lost."""
    chunks = chunk_text(text)
    old = conn.execute(
        "select id, ordinal, text, char_start, char_end from chunk "
        "where document_id=? and page=? order by ordinal",
        (doc_id, page),
    ).fetchall()
    for ordinal, (start, end, body) in enumerate(chunks):
        if ordinal >= len(old):
            conn.execute(
                "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,?,?,?,?,?)",
                (doc_id, page, ordinal, body, start, end),
            )
        elif tuple(old[ordinal])[1:] != (ordinal, body, start, end):
            conn.execute(
                "update chunk set ordinal=?, text=?, char_start=?, char_end=? where id=?",
                (ordinal, body, start, end, old[ordinal]["id"]),
            )
    for row in old[len(chunks) :]:
        conn.execute("delete from chunk where id=?", (row["id"],))
    return chunks


def save_machine_page(conn: sqlite3.Connection, doc: dict, result: OcrPage) -> None:
    chunks = _write_chunks(conn, doc["id"], result.page, result.text)
    scores: list[float | None] = []
    for start, end, _ in chunks:
        inside = [w.confidence for w in result.words if w.start >= start and w.end <= end]
        scores.append(round(sum(inside) / len(inside), 1) if inside else None)
    low = [
        LowWord(start=w.start, end=w.end, confidence=w.confidence)
        for w in result.words
        if w.confidence < LOW_CONFIDENCE
    ]
    record = PageRecord(
        text=result.text,
        confidence=result.confidence,
        chunk_confidence=scores,
        low_words=low[:MAX_LOW_WORDS],
        words=result.words,
        width=result.width,
        height=result.height,
    )
    _put(conn, _page_key(doc["sha256"], result.page), record)


def save_failed_page(conn: sqlite3.Connection, sha: str, page: int) -> None:
    _put(conn, _page_key(sha, page), PageRecord(failed=True))


def forget_failed_pages(conn: sqlite3.Connection, sha: str) -> None:
    prefix = f"{PAGE_PREFIX}{sha}:"
    conn.execute(
        "delete from setting where key >= ? and key < ? and json_extract(value_json,'$.failed') = 1",
        (prefix, prefix + "~"),
    )


def save_owner_text(conn: sqlite3.Connection, doc_id: int, sha: str, page: int, text: str) -> None:
    """Put the owner's corrected text on the page of a book that is being made searchable."""
    if get_job(conn, sha) is None:
        return
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    record = get_page(conn, sha, page) or PageRecord()
    _put(conn, _page_key(sha, page), record.model_copy(update={"owner_text": text, "failed": False}))
    _write_chunks(conn, doc_id, page, text)


def remove_owner_text(conn: sqlite3.Connection, doc_id: int, sha: str, page: int) -> None:
    """Bring back the machine text; without any, the page waits to be read again."""
    record = get_page(conn, sha, page)
    if record is None or record.owner_text is None:
        return
    if record.text is None:
        drop_page(conn, doc_id, sha, page)
        job = get_job(conn, sha)
        if job is not None and job.status == "done":
            put_job(conn, sha, job.model_copy(update={"status": "paused"}))
        return
    _put(conn, _page_key(sha, page), record.model_copy(update={"owner_text": None}))
    _write_chunks(conn, doc_id, page, record.text)


def drop_page(conn: sqlite3.Connection, doc_id: int, sha: str, page: int) -> None:
    conn.execute("delete from setting where key=?", (_page_key(sha, page),))
    conn.execute("delete from chunk where document_id=? and page=?", (doc_id, page))


def used_in_study(conn: sqlite3.Connection, doc_id: int) -> bool:
    return bool(conn.execute("select 1 from study_session where document_id=?", (doc_id,)).fetchone())


def forget_book(conn: sqlite3.Connection, doc_id: int, sha: str) -> None:
    """Remove all OCR text, progress and paragraphs of one scanned book."""
    prefix = f"{PAGE_PREFIX}{sha}:"
    conn.execute("delete from setting where key=?", (JOB_PREFIX + sha,))
    conn.execute("delete from setting where key >= ? and key < ?", (prefix, prefix + "~"))
    conn.execute(
        "delete from chunk where document_id in (select id from document where id=? and scanned=1)", (doc_id,)
    )


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ? or key glob ?", (JOB_PREFIX + "*", PAGE_PREFIX + "*"))


def page_text(conn: sqlite3.Connection, doc: dict, page: int) -> PageText | None:
    record = get_page(conn, doc["sha256"], page)
    if record is None or record.failed:
        return None
    machine = record.source == "ocr"
    return PageText(
        document_id=doc["id"],
        page=page,
        source=record.source,
        text=record.shown,
        confidence=record.confidence if machine else None,
        low_words=record.low_words if machine else [],
    )


def mark(conn: sqlite3.Connection, chunks: list[dict]) -> list[dict]:
    """Say where the text of a scanned book's paragraph came from. Native paragraphs stay as they are."""
    books: dict[int, str | None] = {}
    pages: dict[tuple[str, int], PageRecord | None] = {}
    for chunk in chunks:
        doc_id = chunk["document_id"]
        if doc_id not in books:
            row = conn.execute("select sha256 from document where id=? and scanned=1", (doc_id,)).fetchone()
            books[doc_id] = None if row is None else row["sha256"]
        sha = books[doc_id]
        if sha is None:
            continue
        key = (sha, chunk["page"])
        if key not in pages:
            pages[key] = get_page(conn, *key)
        record = pages[key]
        chunk["text_source"] = "ocr" if record is None else record.source
        if record is not None and record.source == "ocr" and chunk["ordinal"] < len(record.chunk_confidence):
            chunk["confidence"] = record.chunk_confidence[chunk["ordinal"]]
    return chunks


ENGINE_KEY = "library_ocr_engine_v1"


def saved_engine_path(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("select value_json from setting where key=?", (ENGINE_KEY,)).fetchone()
    try:
        value = None if row is None else json.loads(row[0])
    except ValueError:
        return None
    return value if isinstance(value, str) else None


def save_engine_path(conn: sqlite3.Connection, path: str | None) -> None:
    conn.execute("delete from setting where key=?", (ENGINE_KEY,))
    if path is not None:
        conn.execute("insert into setting values (?,?)", (ENGINE_KEY, json.dumps(path)))


AUTO_KEY = "library_ocr_auto_v1"


class AutoOcr(BaseModel):
    """Opt-in: read a scanned book automatically when it is added. Off unless the owner turns it on."""

    model_config = ConfigDict(extra="forbid")
    enabled: bool = False
    languages: Languages = "eng"


def auto_ocr(conn: sqlite3.Connection) -> AutoOcr:
    return _read(conn, AUTO_KEY, AutoOcr) or AutoOcr()


def save_auto_ocr(conn: sqlite3.Connection, value: AutoOcr) -> AutoOcr:
    _put(conn, AUTO_KEY, value)
    return value


def page_records(conn: sqlite3.Connection, doc: dict) -> list[PageRecord | None]:
    """One record per page, in page order; None where the page has no reading yet.

    One batched query for the whole book, not one lookup per page.
    """
    records: list[PageRecord | None] = [None] * (doc["page_count"] or 0)
    for row in _page_rows(conn, doc["sha256"], "value_json"):
        try:
            page = int(row["key"][-5:])
        except ValueError:
            continue
        if 1 <= page <= len(records):
            try:
                records[page - 1] = PageRecord.model_validate_json(row["value_json"])
            except ValueError:  # a damaged record is treated as absent and read again
                records[page - 1] = None
    return records


def pause_orphaned_jobs(conn: sqlite3.Connection) -> int:
    """Pause restored running jobs whose book is no longer in the library."""
    rows = conn.execute(
        "select key from setting where key glob ? "
        "and json_extract(value_json, '$.status') = 'running'",
        (JOB_PREFIX + "*",),
    ).fetchall()
    paused = 0
    for row in rows:
        sha = row["key"][len(JOB_PREFIX):]
        if conn.execute("select 1 from document where sha256=? and scanned=1", (sha,)).fetchone():
            continue
        job = get_job(conn, sha)
        if job is not None and job.status == "running":
            put_job(
                conn,
                sha,
                job.model_copy(
                    update={
                        "status": "paused",
                        "message": "This book is no longer in the library, so reading stopped.",
                    }
                ),
            )
            paused += 1
    return paused
