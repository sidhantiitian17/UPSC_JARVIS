"""OCR text of scanned books, stored as ordinary paragraphs plus one record per page.

The records live in `setting`, keyed by the book's sha256. A scanned book keeps `scanned = 1`: its
paragraphs are a machine reading, so features that promise an exact PDF quotation still refuse them.
Callers hold the app lock; writes run inside a transaction.
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Literal
from uuid import uuid4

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
    watched_grant: str | None = None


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


class BadPage(BaseModel):
    page: int
    reason: Literal["failed", "low_confidence"]
    confidence: float | None = None


class BadPages(BaseModel):
    """One page of the pages-to-check list; `total` counts every bad page of the book."""

    document_id: int
    total: int
    offset: int
    limit: int
    threshold: float = Field(description="Machine confidence below this counts as low, 0 to 100")
    pages: list[BadPage]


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


def stored_languages(conn: sqlite3.Connection, sha: str) -> str | None:
    """The saved language code even if this app no longer knows it, so it can be refused plainly."""
    row = conn.execute("select value_json from setting where key=?", (JOB_PREFIX + sha,)).fetchone()
    try:
        value = None if row is None else json.loads(row[0])
    except ValueError:
        return None
    languages = value.get("languages") if isinstance(value, dict) else None
    return languages if isinstance(languages, str) else None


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


def _page_range(sha: str) -> tuple[str, str]:
    prefix = f"{PAGE_PREFIX}{sha}:"
    return prefix, prefix + "~"


# A page the owner corrected is never bad: their text wins over the machine reading.
_BAD = (
    "json_extract(value_json,'$.owner_text') is null and ("
    "coalesce(json_extract(value_json,'$.failed'),0) = 1 or "
    "(json_extract(value_json,'$.confidence') is not null "
    "and json_extract(value_json,'$.confidence') < ?))"
)


def bad_pages(conn: sqlite3.Connection, doc: dict, *, offset: int, limit: int) -> BadPages:
    """Failed and low-confidence pages, one bounded slice at a time (big books stay cheap)."""
    low, high = _page_range(doc["sha256"])
    where = f"key >= ? and key < ? and {_BAD}"
    total = conn.execute(
        f"select count(*) from setting where {where}", (low, high, LOW_CONFIDENCE)
    ).fetchone()[0]
    rows = conn.execute(
        "select cast(substr(key, ?) as integer) as page, "
        "coalesce(json_extract(value_json,'$.failed'),0) as failed, "
        f"json_extract(value_json,'$.confidence') as confidence from setting where {where} "
        "order by key limit ? offset ?",
        (len(low) + 1, low, high, LOW_CONFIDENCE, limit, offset),
    ).fetchall()
    return BadPages(
        document_id=doc["id"],
        total=total,
        offset=offset,
        limit=limit,
        threshold=LOW_CONFIDENCE,
        pages=[
            BadPage(
                page=row["page"],
                reason="failed" if row["failed"] else "low_confidence",
                confidence=None if row["failed"] else row["confidence"],
            )
            for row in rows
        ],
    )


def next_page(conn: sqlite3.Connection, doc: dict) -> int | None:
    """First unread page. One row comes back however big the book is: the answer is 1 or one
    past a page already stored, so only those candidates are tested, inside SQLite."""
    page_count = doc["page_count"] or 0
    if page_count < 1:
        return None
    low, high = _page_range(doc["sha256"])
    row = conn.execute(
        "with have as (select cast(substr(key, ?) as integer) as page from setting "
        "where key >= ? and key < ?) "
        "select min(candidate) from ("
        "select 1 as candidate union all select page + 1 from have where page < ?"
        ") where candidate <= ? and not exists (select 1 from have where have.page = candidate)",
        (len(low) + 1, low, high, page_count, page_count),
    ).fetchone()
    return row[0]


def status(conn: sqlite3.Connection, doc: dict) -> BookOcr:
    job = get_job(conn, doc["sha256"])
    low, high = _page_range(doc["sha256"])
    # One aggregate row, not one row per page: progress polling stays cheap on big books.
    row = conn.execute(
        "select count(*) as stored, "
        "coalesce(sum(coalesce(json_extract(value_json,'$.failed'),0)),0) as failed, "
        "avg(case when json_extract(value_json,'$.owner_text') is null "
        "then json_extract(value_json,'$.confidence') end) as confidence "
        "from setting where key >= ? and key < ?",
        (low, high),
    ).fetchone()
    return BookOcr(
        document_id=doc["id"],
        status="none" if job is None else job.status,
        languages=None if job is None else job.languages,
        page_count=doc["page_count"] or 0,
        pages_done=row["stored"] - row["failed"],
        pages_failed=row["failed"],
        confidence=None if row["confidence"] is None else round(row["confidence"], 1),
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
WATCHED_AUTO_KEY = "library_ingest_ocr_v1"
_INITIAL_WATCH_REVISION = uuid4().hex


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


class WatchedOcrGrant(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    folder: str
    languages: Languages
    token: str = Field(pattern=r"^[a-f0-9]{32}$")


class WatchedOcrChoice(AutoOcr):
    revision: str = Field(pattern=r"^[a-f0-9]{32}$")


class _WatchedOcrSetting(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    revision: str = Field(pattern=r"^[a-f0-9]{32}$")
    grant: WatchedOcrGrant | None = None


def _watched_setting(conn: sqlite3.Connection) -> _WatchedOcrSetting:
    return _read(conn, WATCHED_AUTO_KEY, _WatchedOcrSetting) or _WatchedOcrSetting(
        revision=_INITIAL_WATCH_REVISION
    )


def watched_folder(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("select value_json from setting where key='library_path'").fetchone()
    try:
        path = None if row is None else json.loads(row[0])
    except ValueError:
        return None
    return path if isinstance(path, str) and Path(path).is_absolute() else None


def watched_ocr(conn: sqlite3.Connection) -> WatchedOcrGrant | None:
    grant = _watched_setting(conn).grant
    return grant if grant is not None and grant.folder == watched_folder(conn) else None


def watched_ocr_choice(conn: sqlite3.Connection) -> WatchedOcrChoice:
    setting = _watched_setting(conn)
    grant = setting.grant
    if grant is not None and grant.folder == watched_folder(conn):
        return WatchedOcrChoice(revision=setting.revision, enabled=True, languages=grant.languages)
    return WatchedOcrChoice(revision=setting.revision)


def save_watched_ocr(
    conn: sqlite3.Connection, folder: str, enabled: bool, languages: Languages
) -> WatchedOcrChoice:
    current = watched_ocr(conn) if enabled else None
    revision = uuid4().hex
    if enabled and (current is None or current.languages != languages):
        current = WatchedOcrGrant(folder=folder, languages=languages, token=uuid4().hex)
    _put(conn, WATCHED_AUTO_KEY, _WatchedOcrSetting(revision=revision, grant=current))
    return WatchedOcrChoice(
        revision=revision, enabled=enabled, languages=current.languages if current else "eng"
    )


def clear_watched_ocr(conn: sqlite3.Connection) -> None:
    # Retire outstanding confirmation with no path/consent carried in the resulting record.
    _put(conn, WATCHED_AUTO_KEY, _WatchedOcrSetting(revision=uuid4().hex))


def watched_pdf_allowed(grant: WatchedOcrGrant, path: str) -> bool:
    """Telegram publishes into the reserved Telegram/ subtree. Never opt it in here."""
    try:
        parts = Path(path).relative_to(grant.folder).parts
    except ValueError:
        return False
    return bool(parts) and ".." not in parts and not (len(parts) > 1 and parts[0].casefold() == "telegram")


def page_records(conn: sqlite3.Connection, doc: dict) -> list[PageRecord | None]:
    """One record per page, in page order; None where the page has no reading yet.

    One batched query for the whole book, not one lookup per page.
    """
    records: list[PageRecord | None] = [None] * (doc["page_count"] or 0)
    # Export alone needs full records; progress/failed-page polling stays bounded.
    low, high = _page_range(doc["sha256"])
    for row in conn.execute(
        "select key, value_json from setting where key >= ? and key < ? order by key",
        (low, high),
    ):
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
        "select key from setting where key glob ? and json_extract(value_json, '$.status') = 'running'",
        (JOB_PREFIX + "*",),
    ).fetchall()
    paused = 0
    for row in rows:
        sha = row["key"][len(JOB_PREFIX) :]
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
