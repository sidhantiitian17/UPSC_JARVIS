"""Adds new PDFs from the owner's library folder by itself.

One thread looks at the folder every few seconds. Files are read and parsed without holding the app lock
for longer than one page, and every file ends with a status the owner can see."""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import threading
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal

import pypdfium2 as pdfium
from pydantic import BaseModel

from jarvis.db.migrate import transaction
from jarvis.library import ocr_book, ocr_jobs, recently_removed, topics
from jarvis.library.extract import _page_text
from jarvis.library.service import LibraryError, known_pdf, read_pdf, store_pdf

if TYPE_CHECKING:
    from jarvis.state import AppState

log = logging.getLogger(__name__)
SETTING_KEY = "library_ingest_v1"
FIRST_LOOK = 4.0  # let the app finish starting
INTERVAL = 20.0
SETTLE = 2.0  # a file must keep its size and time this long, so a running copy is left alone
MAX_FILES = 5000
MAX_DEPTH = 8
MAX_BYTES = 512 << 20
MAX_LISTED = 200
REMOVED = "You removed this book. Use Add PDF to add it again."
TRY_AGAIN = -1  # stored time of a file that could not be opened: tried at every look

FileStatus = Literal["added", "duplicate", "moved", "failed", "removed"]


class IngestFile(BaseModel):
    path: str
    name: str
    status: FileStatus
    message: str
    document_id: int | None
    updated_at: str


class IngestOut(BaseModel):
    folder: str | None
    enabled: bool
    state: Literal["no_folder", "paused", "folder_missing", "working", "watching"]
    current: str | None
    waiting: int
    limited: bool
    checked_at: str | None
    counts: dict[FileStatus, int]
    files: list[IngestFile]


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202 - JSON value
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


def enabled(conn: sqlite3.Connection) -> bool:
    return not (_setting(conn, SETTING_KEY) or {}).get("paused", False)


def set_enabled(conn: sqlite3.Connection, on: bool) -> None:
    if not on:
        ocr_book.clear_watched_ocr(conn)
    conn.execute(
        "insert into setting(key,value_json) values (?,?) on conflict(key) do update "
        "set value_json=excluded.value_json",
        (SETTING_KEY, json.dumps({"paused": not on})),
    )


def _folder(conn: sqlite3.Connection) -> str | None:
    """The folder to import from, or None while import is paused or no folder is chosen."""
    return _setting(conn, "library_path") if enabled(conn) else None


def _record(
    conn: sqlite3.Connection,
    path: str,
    stamp: tuple[int, int],
    status: FileStatus,
    *,
    message: str = "",
    sha256: str | None = None,
    document_id: int | None = None,
) -> None:
    conn.execute(
        "insert or replace into library_ingest_file"
        "(path,size,mtime_ns,sha256,status,message,document_id,updated_at) values (?,?,?,?,?,?,?,?)",
        (path, *stamp, sha256, status, message, document_id, _now()),
    )


def was_removed(conn: sqlite3.Connection, sha256: str) -> bool:
    return bool(
        conn.execute(
            "select 1 from library_ingest_file where sha256=? and status='removed'", (sha256,)
        ).fetchone()
    )


def note_removed(conn: sqlite3.Connection, path: str, sha256: str) -> None:
    """A book the owner removed must not come back from the folder by itself."""
    conn.execute("delete from library_ingest_file where sha256=?", (sha256,))
    _record(conn, path, (0, TRY_AGAIN), "removed", message=REMOVED, sha256=sha256)


def note_added(conn: sqlite3.Connection, doc_id: int) -> None:
    """The owner added these bytes by hand, so an earlier removal no longer counts."""
    conn.execute(
        "delete from library_ingest_file where status='removed' "
        "and sha256=(select sha256 from document where id=?)",
        (doc_id,),
    )
    row = conn.execute("select sha256 from document where id=?", (doc_id,)).fetchone()
    if row:
        recently_removed.forget(conn, row["sha256"])


def privacy_count(conn: sqlite3.Connection) -> int:
    return conn.execute(
        "select (select count(*) from library_ingest_file)+(select count(*) from document_topic_suggestion)"
    ).fetchone()[0] + recently_removed.count(conn)


def privacy_clear(conn: sqlite3.Connection) -> None:
    ocr_book.clear_watched_ocr(conn)
    conn.execute("delete from library_ingest_file")
    recently_removed.clear(conn)
    conn.execute("delete from document_topic_suggestion")
    conn.execute("delete from link where src_type='document' and dst_type='node' and kind='tag'")
    if _setting(conn, "library_path"):
        set_enabled(conn, False)  # the PDFs are still in the folder and would come back at once


def _stamp(path: str) -> tuple[int, int]:
    info = os.stat(path)
    return info.st_size, info.st_mtime_ns


def _pdfs(folder: str) -> Iterator[str]:
    """PDF files in the folder and its sub-folders. Hidden folders and links are left out."""
    base = folder.rstrip("/\\").count(os.sep)
    for root, dirs, names in os.walk(folder):
        dirs[:] = (
            sorted(d for d in dirs if not d.startswith(".") and not os.path.islink(os.path.join(root, d)))
            if root.count(os.sep) - base < MAX_DEPTH
            else []
        )
        for name in sorted(names):
            path = os.path.join(root, name)
            if name.lower().endswith(".pdf") and not name.startswith("._") and not os.path.islink(path):
                yield path


class FolderIngest:
    def __init__(self, state: AppState) -> None:
        self._state = state
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._looking = threading.Lock()
        self._current: str | None = None
        self._waiting = 0
        self._limited = False
        self._checked_at: str | None = None

    # Thread

    def start(self) -> None:
        if self._thread is None:
            self._stop.clear()
            self._thread = threading.Thread(target=self._run, name="jarvis-library-folder", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(5)
            self._thread = None

    def wake(self) -> None:
        self._wake.set()

    def _run(self) -> None:
        delay = FIRST_LOOK
        while True:
            self._wake.wait(delay)
            self._wake.clear()
            if self._stop.is_set():
                return
            try:
                self.look()
            except sqlite3.Error:
                log.warning("The library folder could not be checked.", exc_info=True)
            delay = INTERVAL

    # Work

    def look(self, settle: float = SETTLE) -> None:
        """Check the folder once and import what is new."""
        with self._looking:
            with self._state.lock:
                folder = _folder(self._state.conn)
                known = {
                    r["path"]: (r["size"], r["mtime_ns"], r["status"])
                    for r in self._state.conn.execute(
                        "select path,size,mtime_ns,status from library_ingest_file"
                    )
                }
            if folder is None or not os.path.isdir(folder):
                return
            fresh: dict[str, tuple[int, int]] = {}
            seen: set[str] = set()
            self._limited = False
            for path in _pdfs(folder):
                if len(seen) >= MAX_FILES:
                    self._limited = True
                    break
                seen.add(path)
                try:
                    stamp = _stamp(path)
                except OSError:
                    continue
                if known.get(path, (None, None))[:2] != stamp:
                    fresh[path] = stamp
            if not self._limited:
                self._forget(p for p, row in known.items() if p not in seen and row[2] != "removed")
            try:
                if fresh and not self._stop.wait(settle):
                    self._waiting = len(fresh)
                    for path, stamp in fresh.items():
                        if self._stop.is_set() or not self._import(folder, path, stamp):
                            break
                        self._waiting -= 1
            finally:
                self._current, self._waiting = None, 0
            self._checked_at = _now()

    def _forget(self, paths: Iterator[str]) -> None:
        gone = [(path,) for path in paths]
        if gone:
            with self._state.lock, transaction(self._state.conn):
                self._state.conn.executemany("delete from library_ingest_file where path=?", gone)

    def _import(self, folder: str, path: str, stamp: tuple[int, int]) -> bool:
        """False when the owner paused import or chose another folder meanwhile."""
        state, conn = self._state, self._state.conn
        self._current = os.path.relpath(path, folder)
        with state.lock:
            if _folder(conn) != folder:
                return False
            granted = ocr_book.watched_ocr(conn)

        def finish(status: FileStatus, when: tuple[int, int] = stamp, **more: object) -> bool:
            with state.lock:
                if _folder(conn) != folder:
                    return False
                _record(conn, path, when, status, **more)
                return True

        try:
            if _stamp(path) != stamp:
                return True  # still being copied; the next look takes it
            digest, content = read_pdf(Path(path), MAX_BYTES)
            if _stamp(path) != stamp:
                return True
            with state.lock:
                if _folder(conn) != folder:
                    return False
                if self._settled(path, stamp, digest):
                    return True
            pages = self._pages(content)
        except LibraryError as error:
            return finish("failed", message=str(error))
        except pdfium.PdfiumError:
            return finish(
                "failed", message="This PDF could not be read. It may be damaged or locked with a password."
            )
        except OSError:
            again = "This file could not be opened. Jarvis will try again."
            return finish("failed", (stamp[0], TRY_AGAIN), message=again)
        if pages is None:
            return False
        with state.lock:
            if _folder(conn) != folder:
                return False
            if self._settled(path, stamp, digest):  # added or removed by the owner meanwhile
                return True
            doc = store_pdf(conn, Path(path), digest, pages)
            message = ""
            if doc["scanned"]:
                message = "Scanned: it can be read, but not searched yet."
                if granted is not None and doc["page_count"] and ocr_book.watched_pdf_allowed(granted, path):
                    ocr_status = ocr_jobs.runner(state).auto_start(doc["id"], watched_grant=granted.token)
                    if ocr_status == "scheduled":
                        message = "Scanned: automatic local OCR was scheduled. See the book for progress."
                    elif ocr_status == "paused":
                        message = "Scanned: automatic local OCR could not start. See the book for details."
            _record(
                conn,
                path,
                stamp,
                "added",
                message=message,
                sha256=digest,
                document_id=doc["id"],
            )
        if not doc["scanned"]:
            try:
                topics.suggest(state, doc["id"], ask_model=True)
            except KeyError:
                pass  # removed again already
        return True

    def _settled(self, path: str, stamp: tuple[int, int], digest: str) -> bool:
        """True when these bytes need no import. The caller holds the lock."""
        conn = self._state.conn
        doc = known_pdf(conn, digest, Path(path))
        if doc is None:
            if not was_removed(conn, digest):
                return False
            _record(conn, path, stamp, "removed", message=REMOVED, sha256=digest)
            return True
        status, message = "duplicate", f"Same file as “{doc['title']}”."
        if doc["moved"]:
            status, message = "moved", f"“{doc['title']}” now opens from here."
        elif os.path.samefile(doc["path"], path):
            status, message = "added", ""
        _record(conn, path, stamp, status, message=message, sha256=digest, document_id=doc["id"])
        return True

    def _pages(self, content: bytes) -> list[str] | None:
        """PDFium is not thread-safe, so each step holds the app lock, but never for a whole book."""
        lock = self._state.lock
        with lock:
            pdf = pdfium.PdfDocument(content)
        try:
            pages = []
            for number in range(len(pdf)):
                if self._stop.is_set():
                    return None
                with lock:
                    pages.append(_page_text(pdf[number]))
                time.sleep(0.001)  # let waiting requests take the lock
            return pages
        finally:
            with lock:
                pdf.close()

    # For the screen. The caller holds the lock.

    def status(self) -> IngestOut:
        conn = self._state.conn
        folder, on = _setting(conn, "library_path"), enabled(conn)
        if folder is None:
            state = "no_folder"
        elif not on:
            state = "paused"
        elif not os.path.isdir(folder):
            state = "folder_missing"
        else:
            state = "working" if self._current else "watching"
        rows = conn.execute(
            "select path,status,message,document_id,updated_at from library_ingest_file "
            "order by status<>'failed', updated_at desc, path limit ?",
            (MAX_LISTED,),
        )

        def name(path: str) -> str:
            inside = folder is not None and path.startswith(folder.rstrip("/\\") + os.sep)
            return os.path.relpath(path, folder) if inside else os.path.basename(path)

        return IngestOut(
            folder=folder,
            enabled=on,
            state=state,
            current=self._current,
            waiting=self._waiting,
            limited=self._limited,
            checked_at=self._checked_at,
            counts={
                r["status"]: r["n"]
                for r in conn.execute("select status,count(*) n from library_ingest_file group by status")
            },
            files=[IngestFile(name=name(r["path"]), **dict(r)) for r in rows],
        )

    def retry_failed(self) -> None:
        self._state.conn.execute("delete from library_ingest_file where status='failed'")


def folder_ingest(state: AppState) -> FolderIngest:
    """The one importer of this app."""
    with state.lock:
        found = getattr(state, "_folder_ingest", None)
        if found is None:
            found = state._folder_ingest = FolderIngest(state)
        return found
