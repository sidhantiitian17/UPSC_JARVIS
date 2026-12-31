"""Library folder import, book topics, moved files and removal (specs/library-folder.feature)."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, FastAPI, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import drive_connect, ingest, ocr_book, recently_removed, removal, topics
from jarvis.library.service import LibraryError, get_document, read_pdf
from jarvis.routers.review_access import review_access
from jarvis.state import AppState

GONE = "This book is no longer in the library."


class Body(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class IngestSwitch(Body):
    enabled: bool


class IngestCheck(Body):
    retry_failed: bool = False


class DriveConnect(Body):
    folder: str = Field(min_length=1, max_length=4096)


class WatchedOcrSwitch(Body):
    folder: str = Field(min_length=1, max_length=4096)
    revision: str = Field(pattern=r"^[a-f0-9]{32}$")
    enabled: bool
    languages: ocr_book.Languages = "eng"
    confirmed: bool


class RemoveBook(Body):
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool


class BookRemoved(BaseModel):
    removed: bool


class ConfirmOnly(Body):
    confirmed: bool


class FindFile(Body):
    path: str = Field(min_length=1, max_length=4096)


class BookFile(BaseModel):
    document_id: int
    path: str


class TopicDecision(Body):
    node_id: str = Field(min_length=1, max_length=200)
    action: Literal["accept", "dismiss", "remove"]


def build_router(state: AppState) -> APIRouter:
    importer = ingest.folder_ingest(state)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        importer.start()
        try:
            yield
        finally:
            importer.stop()

    router = APIRouter(prefix="/library", tags=["library"], lifespan=lifespan)

    @router.get("/ingest", response_model=ingest.IngestOut)
    def ingest_status() -> ingest.IngestOut:
        with state.lock:
            return importer.status()

    @router.put("/ingest", response_model=ingest.IngestOut)
    def ingest_switch(body: IngestSwitch) -> ingest.IngestOut:
        with state.lock:
            ingest.set_enabled(state.conn, body.enabled)
            importer.wake()
            return importer.status()

    @router.post("/ingest/check", response_model=ingest.IngestOut)
    def ingest_check(body: IngestCheck) -> ingest.IngestOut:
        with state.lock:
            if body.retry_failed:
                importer.retry_failed()
            importer.wake()
            return importer.status()

    @router.get("/drive-connect", response_model=drive_connect.DriveConnectOut)
    def drive_connect_status() -> drive_connect.DriveConnectOut:
        """The connected local synced folder and its NCERT detection, by name only."""
        with state.lock:
            folder = drive_connect.current_folder(state.conn)
            status = importer.status()
        scan = drive_connect.scan_folder(folder) if folder and os.path.isdir(folder) else None
        return drive_connect.DriveConnectOut(
            connected=scan is not None, folder=folder, scan=scan, ingest=status
        )

    @router.post("/drive-connect", response_model=drive_connect.DriveConnectOut)
    def drive_connect_folder(body: DriveConnect) -> drive_connect.DriveConnectOut:
        """One pick connects a local synced Drive folder: it becomes the library
        folder, import turns on and a check starts. No Google sign-in is used."""
        try:
            folder = drive_connect.checked_folder(body.folder)
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
        scan = drive_connect.scan_folder(folder)
        with state.lock:
            drive_connect.connect(state.conn, folder)
            importer.wake()
            status = importer.status()
        return drive_connect.DriveConnectOut(connected=True, folder=folder, scan=scan, ingest=status)

    @router.get("/ingest/ocr", response_model=ocr_book.WatchedOcrChoice)
    def watched_ocr_status(response: Response) -> ocr_book.WatchedOcrChoice:
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            return ocr_book.watched_ocr_choice(state.conn)

    @router.put("/ingest/ocr", response_model=ocr_book.WatchedOcrChoice)
    def choose_watched_ocr(body: WatchedOcrSwitch, response: Response) -> ocr_book.WatchedOcrChoice:
        if not body.confirmed:
            raise HTTPException(422, "Confirm automatic local OCR for this library folder.")
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            if (
                body.folder != ocr_book.watched_folder(state.conn)
                or body.revision != ocr_book.watched_ocr_choice(state.conn).revision
            ):
                raise HTTPException(409, "The folder or OCR choice changed. Review the current setting.")
            return ocr_book.save_watched_ocr(state.conn, body.folder, body.enabled, body.languages)

    @router.get("/missing-files", response_model=list[int])
    def missing_files() -> list[int]:
        """Books whose PDF is not at its saved place now."""
        with state.lock:
            rows = state.conn.execute("select id,path from document order by id").fetchall()
        return [r["id"] for r in rows if not os.path.isfile(r["path"])]

    @router.post("/documents/{doc_id}/relocate", response_model=BookFile)
    def relocate(doc_id: int, body: FindFile) -> BookFile:
        path = Path(body.path)
        try:
            if not path.is_absolute():
                raise LibraryError("Pick the PDF file itself.")
            digest, _ = read_pdf(path)
        except LibraryError as e:
            raise HTTPException(422, str(e)) from e
        except OSError as e:
            raise HTTPException(422, "That PDF could not be read.") from e
        with state.lock:
            doc = get_document(state.conn, doc_id)
            if doc is None:
                raise HTTPException(404, GONE)
            if doc["sha256"] != digest:
                raise HTTPException(
                    409,
                    "That is a different file. Pick the exact PDF you added, or add this one as a new book.",
                )
            state.conn.execute("update document set path=? where id=?", (str(path), doc_id))
        return BookFile(document_id=doc_id, path=str(path))

    @router.get("/documents/{doc_id}/removal", response_model=removal.RemovalPreview)
    def removal_preview(doc_id: int) -> removal.RemovalPreview:
        with state.lock:
            try:
                return removal.preview(state.conn, doc_id)
            except KeyError as e:
                raise HTTPException(404, GONE) from e

    @router.delete("/documents/{doc_id}", response_model=BookRemoved)
    def remove_document(doc_id: int, body: RemoveBook) -> BookRemoved:
        if not body.confirmed:
            raise HTTPException(422, "Confirm that this book and its records may be removed.")
        with review_access(state):
            # Replies and prompts being prepared from this book must not be saved afterwards.
            state.interview_privacy_revision += 1
            state.ca_prompt_broker.clear()
            try:
                removal.remove(state.conn, doc_id, body.revision)
            except KeyError as e:
                raise HTTPException(404, GONE) from e
            except LibraryError as e:
                raise HTTPException(409, str(e)) from e
        return BookRemoved(removed=True)

    @router.get("/recently-removed", response_model=list[recently_removed.RecentlyRemoved])
    def recently_removed_list() -> list[recently_removed.RecentlyRemoved]:
        with state.lock:
            return recently_removed.listing(state.conn)

    @router.post("/recently-removed/{sha256}/restore", response_model=recently_removed.BookRestored)
    def recently_removed_restore(sha256: str, body: ConfirmOnly) -> recently_removed.BookRestored:
        if not body.confirmed:
            raise HTTPException(422, "Confirm that this book may be added back.")
        with review_access(state):
            try:
                return recently_removed.restore(state.conn, sha256)
            except KeyError as e:
                raise HTTPException(404, "That book is not in Recently removed.") from e
            except LibraryError as e:
                raise HTTPException(409, str(e)) from e

    @router.delete("/recently-removed/{sha256}", response_model=BookRemoved)
    def recently_removed_forget(sha256: str, body: ConfirmOnly) -> BookRemoved:
        if not body.confirmed:
            raise HTTPException(422, "Confirm that this entry may be forgotten for good.")
        with state.lock:
            if not recently_removed.forget(state.conn, sha256):
                raise HTTPException(404, "That book is not in Recently removed.")
        return BookRemoved(removed=True)

    @router.get("/topics", response_model=list[topics.BookTopic])
    def book_topics() -> list[topics.BookTopic]:
        with state.lock:
            return topics.listing(state.conn)

    @router.post("/documents/{doc_id}/topics", response_model=list[topics.BookTopic])
    def decide_topic(doc_id: int, body: TopicDecision) -> list[topics.BookTopic]:
        with state.lock:
            try:
                topics.decide(state.conn, doc_id, body.node_id, body.action)
            except KeyError as e:
                raise HTTPException(409, "That suggestion is no longer there.") from e
            return topics.listing(state.conn, doc_id)

    @router.post("/documents/{doc_id}/topics/suggest", response_model=list[topics.BookTopic])
    def suggest_topics(doc_id: int) -> list[topics.BookTopic]:
        try:
            topics.suggest(state, doc_id, ask_model=True)
        except KeyError as e:
            raise HTTPException(404, GONE) from e
        with state.lock:
            return topics.listing(state.conn, doc_id)

    return router
