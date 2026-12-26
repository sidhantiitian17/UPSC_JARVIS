"""Background reading of scanned books: one thread, one page at a time, never holding the app lock
while a page is read. Progress is in the database, so a pause or a restart loses at most one page."""

from __future__ import annotations

import hashlib
import os
import sqlite3
import threading
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from jarvis.db.migrate import transaction
from jarvis.library import ocr_book, transcripts
from jarvis.library.service import get_document
from jarvis.library.source_proof import local_source_path
from jarvis.mains import ocr, ocr_engine
from jarvis.mains.ocr_engine import LANGUAGE_NAMES

if TYPE_CHECKING:
    from jarvis.state import AppState

RESTART_DELAY = 5.0  # let the app finish starting before work continues
MAX_FAILURES_IN_A_ROW = 5
MOVED = "The PDF was moved or deleted. Put it back in its original place, then resume."
CHANGED = "The PDF changed since it was added. Add the new version to the library."
WATCHED_OFF = "Automatic OCR for this library folder is off or changed. Resume this book if you want."
NO_ENGINE = "Tesseract OCR was not found on this computer. Install it or pick where it is, then resume."
MANY_FAILURES = "Several pages in a row could not be read. Check the PDF and Tesseract, then resume."
UNEXPECTED = (
    "Reading stopped because something unexpected went wrong. Finished pages are kept; resume to try again."
)


class NotFound(KeyError):
    pass


class Refused(ValueError):
    """The action does not fit the book's present state; the message is safe to show."""


class _Pause(Exception):
    """Stop this book with a plain reason; finished pages are kept."""


def _identity(path: Path) -> tuple[int, int, int]:
    info = path.stat()
    return info.st_ino, info.st_size, info.st_mtime_ns


class Runner:
    def __init__(self, state: AppState) -> None:
        self._state = state
        self._thread: threading.Thread | None = None
        self._wake = threading.Event()
        self._interrupt = threading.Event()
        self._checked: dict[str, tuple[int, int, int]] = {}
        self._failures: dict[str, int] = {}

    # Owner actions. The caller holds the app lock.

    def _book(self, conn: sqlite3.Connection, doc_id: int) -> dict:
        doc = get_document(conn, doc_id)
        if doc is None:
            raise NotFound(doc_id)
        if not doc["scanned"] or not doc["page_count"]:
            raise Refused("This book already has readable text.")
        return doc

    def start(self, doc_id: int, languages: str | None, *, watched_grant: str | None = None) -> dict:
        """Start a book, or resume it and retry pages that failed."""
        conn = self._state.conn
        doc = self._book(conn, doc_id)
        job = ocr_book.get_job(conn, doc["sha256"])
        chosen = languages or (
            job.languages if job is not None else ocr_book.stored_languages(conn, doc["sha256"]) or "eng"
        )
        for code in chosen.split("+"):
            if code not in LANGUAGE_NAMES:
                raise Refused(f"The OCR language '{code}' is not supported. Pick English or Hindi.")
        engine = ocr_engine.find_engine(refresh=True)
        if engine is None:
            raise ocr.OcrUnavailable(NO_ENGINE)
        for code in chosen.split("+"):
            if code not in engine.languages:
                raise Refused(f"Tesseract has no {LANGUAGE_NAMES[code]} data. Install it, then try again.")
        with transaction(conn):
            ocr_book.forget_failed_pages(conn, doc["sha256"])
            ocr_book.put_job(
                conn,
                doc["sha256"],
                ocr_book.Job(status="running", languages=chosen, watched_grant=watched_grant),
            )
        self._failures.pop(doc["sha256"], None)
        self.wake()
        return doc

    def auto_start(
        self, doc_id: int, *, watched_grant: str | None = None
    ) -> Literal["scheduled", "paused"] | None:
        """Opt-in reading after import; a watched import never retries an existing job."""
        conn = self._state.conn
        choice = None
        admitted = False
        try:
            grant = ocr_book.watched_ocr(conn) if watched_grant is not None else None
            if watched_grant is not None:
                if grant is None or grant.token != watched_grant:
                    return None
                choice = ocr_book.AutoOcr(enabled=True, languages=grant.languages)
            else:
                choice = ocr_book.auto_ocr(conn)
                if not choice.enabled:
                    return None
            doc = get_document(conn, doc_id)
            if doc is None or not doc["scanned"]:
                return None
            if grant is not None and (
                not doc["page_count"]
                or not ocr_book.watched_pdf_allowed(grant, doc["path"])
                or conn.execute(
                    "select 1 from setting where key=?", (ocr_book.JOB_PREFIX + doc["sha256"],)
                ).fetchone()
            ):
                return None
            job = ocr_book.get_job(conn, doc["sha256"])
            if job is not None and not (job.status == "paused" and job.message):
                return None  # running, done, or paused by the owner: leave it as it is
            admitted = True
            if watched_grant is None:
                self.start(doc_id, choice.languages)
            else:
                self.start(doc_id, choice.languages, watched_grant=watched_grant)
            return "scheduled"
        except Exception as exc:  # the book is already imported; OCR must not 500 it
            if watched_grant is not None and not admitted:
                return None  # no current watched-folder approval was established
            message = (
                str(exc)
                if isinstance(exc, (ocr.OcrUnavailable, Refused))
                else "Automatic reading could not start. Start it from the book page."
            )
            try:
                doc = get_document(conn, doc_id)
                if doc is not None:
                    job = ocr_book.get_job(conn, doc["sha256"])
                    if job is None or job.status != "running":
                        languages = choice.languages if choice is not None else "eng"
                        ocr_book.put_job(
                            conn,
                            doc["sha256"],
                            ocr_book.Job(
                                status="paused",
                                languages=languages,
                                message=message,
                                watched_grant=watched_grant,
                            ),
                        )
                        return "paused"
            except Exception:
                pass  # even recording the pause must not fail the import
            return None

    def pause(self, doc_id: int) -> dict:
        conn = self._state.conn
        doc = self._book(conn, doc_id)
        job = ocr_book.get_job(conn, doc["sha256"])
        if job is None or job.status != "running":
            raise Refused("This book is not being read now.")
        ocr_book.put_job(conn, doc["sha256"], job.model_copy(update={"status": "paused"}))
        self._interrupt.set()
        return doc

    def cancel(self, doc_id: int) -> dict:
        conn = self._state.conn
        doc = self._book(conn, doc_id)
        if ocr_book.get_job(conn, doc["sha256"]) is None:
            raise Refused("This book has no OCR text.")
        if ocr_book.used_in_study(conn, doc_id):
            raise Refused(
                "A study session already uses this book's text, so it cannot be removed. "
                "Pause instead, or correct single pages."
            )
        with transaction(conn):
            ocr_book.forget_book(conn, doc_id, doc["sha256"])
        self._interrupt.set()
        return doc

    # Background thread.

    def wake(self, delay: float = 0) -> None:
        with self._state.lock:
            self._wake.set()
            if self._thread is None:
                self._thread = threading.Thread(
                    target=self._run, args=(delay,), name="jarvis-book-ocr", daemon=True
                )
                self._thread.start()

    def join(self, timeout: float) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _run(self, delay: float) -> None:
        if delay:
            self._wake.clear()
            self._wake.wait(delay)  # an owner action starts work at once
        doc: dict | None = None
        try:
            while True:
                with self._state.lock:
                    doc = ocr_book.running_book(self._state.conn)
                    if doc is None:
                        return
                    self._interrupt.clear()
                try:
                    self._step(doc)
                except _Pause as reason:
                    self._stop_book(doc["sha256"], str(reason))
        except Exception:
            # Never strand a book "running" or leave a dead thread wake() cannot replace:
            # pause the book with a plain reason; finished pages are kept.
            if doc is not None:
                try:
                    self._stop_book(doc["sha256"], UNEXPECTED)
                except Exception:
                    pass  # the database itself is closing; progress is saved for next start
        finally:
            with self._state.lock:
                if self._thread is threading.current_thread():
                    self._thread = None
                    # A start that landed while this thread was leaving found no thread to
                    # wake; do not leave its book running with nobody reading it.
                    try:
                        if ocr_book.running_book(self._state.conn) is not None:
                            self.wake()
                    except Exception:
                        pass

    def _stop_book(self, sha: str, message: str) -> None:
        with self._state.lock:
            job = ocr_book.get_job(self._state.conn, sha)
            if job is not None and job.status == "running":
                stopped = job.model_copy(update={"status": "paused", "message": message})
                ocr_book.put_job(self._state.conn, sha, stopped)

    def _verified(self, doc: dict) -> Path:
        """Full hash once per run and file version; afterwards the file's identity is enough."""
        try:
            path = local_source_path(doc["path"])
            before = _identity(path)
            if self._checked.get(doc["sha256"]) != before:
                with path.open("rb") as file:
                    digest = hashlib.file_digest(file, "sha256").hexdigest()
                if digest != doc["sha256"] or _identity(path) != before:
                    raise _Pause(CHANGED)
                self._checked[doc["sha256"]] = before
            return Path(os.path.abspath(path))
        except OSError:
            raise _Pause(MOVED) from None

    def _watch_allowed(self, path: str, job: ocr_book.Job) -> bool:
        if job.watched_grant is None:
            return True
        grant = ocr_book.watched_ocr(self._state.conn)
        return (
            grant is not None
            and grant.token == job.watched_grant
            and ocr_book.watched_pdf_allowed(grant, path)
        )

    def _pause_if_revoked(self, doc: dict, job: ocr_book.Job) -> bool:
        """Caller holds the lock. Never overwrite a different or manually resumed job."""
        if job.watched_grant is None:
            return False
        conn = self._state.conn
        current = ocr_book.get_job(conn, doc["sha256"])
        stored = conn.execute("select path,sha256 from document where id=?", (doc["id"],)).fetchone()
        if (
            stored is None
            or stored["sha256"] != doc["sha256"]
            or current is None
            or current.status != "running"
            or current.watched_grant != job.watched_grant
        ):
            return True
        if self._watch_allowed(stored["path"], current):
            return False
        ocr_book.put_job(
            conn, doc["sha256"], current.model_copy(update={"status": "paused", "message": WATCHED_OFF})
        )
        return True

    def _step(self, doc: dict) -> None:
        state, sha = self._state, doc["sha256"]
        with state.lock:
            job = ocr_book.get_job(state.conn, sha)
            page = ocr_book.next_page(state.conn, doc)
            if job is None or job.status != "running" or self._pause_if_revoked(doc, job):
                return
            if page is None:
                ocr_book.put_job(state.conn, sha, job.model_copy(update={"status": "done"}))
                return
            try:
                owner = transcripts.owner_text(state.conn, doc["id"], page, sha)
            except transcripts.Conflict:
                raise _Pause("Saved page transcripts are damaged, so reading stopped.") from None
            if owner is not None:
                with transaction(state.conn):
                    ocr_book.save_owner_text(state.conn, doc["id"], sha, page, owner)
                return

        def stopped() -> bool:
            if self._interrupt.is_set():
                return True
            if job.watched_grant is None:
                return False
            with state.lock:
                return self._pause_if_revoked(doc, job)

        path = self._verified(doc)
        if stopped():
            return
        result: ocr.OcrPage | None = None
        try:
            result = ocr.recognise(path, page=page, languages=job.languages, stop=stopped)
        except ocr.OcrStopped:
            return
        except ocr.OcrUnavailable:
            if ocr_engine.find_engine(refresh=True) is None:
                raise _Pause(NO_ENGINE) from None
        except ValueError:
            pass
        # The text belongs to this edition only if the file did not change while it was read.
        try:
            if _identity(path) != self._checked[sha]:
                raise _Pause(CHANGED)
        except OSError:
            raise _Pause(MOVED) from None

        with state.lock:
            current = ocr_book.get_job(state.conn, sha)
            stored = get_document(state.conn, doc["id"])
            if (
                current is None
                or current.status != "running"
                or stored is None
                or stored["sha256"] != sha
                or self._pause_if_revoked(doc, job)
                or ocr_book.get_page(state.conn, sha, page) is not None  # corrected by the owner meanwhile
            ):
                return
            with transaction(state.conn):
                if result is None:
                    ocr_book.save_failed_page(state.conn, sha, page)
                else:
                    ocr_book.save_machine_page(state.conn, doc, result)
        # Counted per book: one book's bad pages must not pause another book.
        self._failures[sha] = self._failures.get(sha, 0) + 1 if result is None else 0
        if self._failures[sha] >= MAX_FAILURES_IN_A_ROW:
            self._failures[sha] = 0
            raise _Pause(MANY_FAILURES)


def runner(state: AppState) -> Runner:
    """The one runner of this app. Unfinished books continue after a restart."""
    found = getattr(state, "_book_ocr_runner", None)
    if found is None:
        with state.lock:
            saved = ocr_book.saved_engine_path(state.conn)
            ocr_engine.use_owner_path(None if saved is None else Path(saved))
            found = Runner(state)
            state._book_ocr_runner = found
            ocr_book.pause_orphaned_jobs(state.conn)
            if ocr_book.running_book(state.conn) is not None:
                found.wake(RESTART_DELAY)
    return found
