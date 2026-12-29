"""Highlights on the page, time per page, and the PYQs of a page range (specs/reader-marks.feature)."""

from __future__ import annotations

import json
import logging
import sqlite3
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import annotations, highlights, page_time, pyq_relevance
from jarvis.library.service import LibraryError, get_document
from jarvis.state import AppState
from jarvis.study.session_range import READER_MAX_PAGES, RangeUnavailable
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import authority_write
from jarvis.vault import highlights as vault_highlights
from jarvis.vault.writer import VaultError, VaultWriter

log = logging.getLogger(__name__)

Sha = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
HighlightId = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]
Page = Annotated[int, Field(ge=1, le=100_000)]


class Body(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class HighlightIn(Body):
    book_sha256: Sha
    page: Page
    quote: str = Field(min_length=1, max_length=highlights.MAX_QUOTE)
    occurrence: int = Field(ge=0, le=10_000)
    note: str = Field(default="", max_length=highlights.MAX_NOTE)


class HighlightNoteIn(Body):
    version: int = Field(ge=1)
    note: str = Field(max_length=highlights.MAX_NOTE)


class HighlightDeleteIn(Body):
    version: int = Field(ge=1)


class ReaderHighlight(BaseModel):
    id: str
    version: int
    page: int
    quote: str
    occurrence: int
    note: str


class ParagraphNote(BaseModel):
    id: str
    chunk_id: int
    ordinal: int
    quote: str
    note: str


class PageMarks(BaseModel):
    highlights: list[ReaderHighlight]
    paragraph_notes: list[ParagraphNote]
    hidden_notes: int
    """Paragraph notes that are not shown because their PDF text can no longer be verified."""


class HighlightSaved(BaseModel):
    highlight: ReaderHighlight
    vault_warning: str | None = None


class HighlightDeleted(BaseModel):
    deleted: bool
    vault_warning: str | None = None


class HighlightsVault(BaseModel):
    path: str | None
    """The note inside the vault, or null when no vault is chosen or it was not written."""
    warning: str | None = None


class RangePyqsIn(Body):
    start_page: Page
    end_page: Page
    book_sha256: Sha
    confirmed: bool


class PageTimeIn(Body):
    page: Page
    ms: int = Field(ge=1, le=page_time.MAX_REPORT_MS)


class PageTimeAdded(BaseModel):
    credited_ms: int


class StripPage(BaseModel):
    page: int
    seconds: int
    marks: int


class PageStrip(BaseModel):
    page_count: int
    pages: list[StripPage]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/reader-marks/documents/{doc_id}", tags=["reader marks"])
    clock = page_time.PageClock()

    def run(work):
        try:
            with state.lock:
                return work()
        except KeyError as error:
            raise HTTPException(404, "This book or highlight no longer exists.") from error
        except highlights.HighlightConflict as error:
            raise HTTPException(409, str(error)) from error
        except LibraryError as error:
            raise HTTPException(422, str(error)) from error

    def to_vault(doc_id: int) -> dict:
        """The highlight is already saved in the app, so a vault problem is only a warning."""
        try:
            with state.lock:
                row = state.conn.execute("select value_json from setting where key='vault_path'").fetchone()
                root = json.loads(row["value_json"]) if row else None
                doc = get_document(state.conn, doc_id)
                if not root or doc is None:
                    return {"path": None}
                notes, hidden = annotations.notes_of(state.conn, doc_id)
                if hidden:
                    raise VaultError(
                        "Some paragraph notes no longer match the PDF, so the old note was kept."
                    )
                items = [*highlights.of_book(state.conn, doc_id), *notes]
                items.sort(key=lambda item: (item["page"], item["char_start"], item["char_end"]))
                writer = VaultWriter(root, secrets=state.secrets.values)
                return {"path": vault_highlights.save(writer, doc_id, doc["title"], items)}
        except VaultError as error:
            return {"path": None, "warning": f"Your vault note was not updated. {error}"}
        except Exception:  # noqa: BLE001 - a broken vault must never break reading
            log.warning("Highlights vault note failed", exc_info=True)
            return {"path": None, "warning": "Your vault note was not updated."}

    @router.get("/pages/{page}", response_model=PageMarks)
    def page_marks(
        doc_id: int,
        page: int,
        response: Response,
        book_sha256: Annotated[str, Query(pattern=r"^[a-f0-9]{64}$")],
    ) -> dict:
        response.headers["Cache-Control"] = "no-store"

        def load() -> dict:
            found = highlights.on_page(state.conn, doc_id, page, book_sha256)
            notes, hidden = annotations.notes_of(state.conn, doc_id, page)
            return {"highlights": found, "paragraph_notes": notes, "hidden_notes": hidden}

        return run(load)

    @router.post("/highlights", response_model=HighlightSaved)
    def add_highlight(doc_id: int, body: HighlightIn) -> dict:
        saved = run(lambda: highlights.create(state.conn, doc_id, **body.model_dump()))
        return {"highlight": saved, "vault_warning": to_vault(doc_id).get("warning")}

    @router.put("/highlights/{highlight_id}", response_model=HighlightSaved)
    def edit_highlight(doc_id: int, highlight_id: HighlightId, body: HighlightNoteIn) -> dict:
        saved = run(lambda: highlights.update_note(state.conn, doc_id, highlight_id, body.version, body.note))
        return {"highlight": saved, "vault_warning": to_vault(doc_id).get("warning")}

    @router.delete("/highlights/{highlight_id}", response_model=HighlightDeleted)
    def delete_highlight(doc_id: int, highlight_id: HighlightId, body: HighlightDeleteIn) -> dict:
        run(lambda: highlights.remove(state.conn, doc_id, highlight_id, body.version))
        return {"deleted": True, "vault_warning": to_vault(doc_id).get("warning")}

    @router.post("/vault", response_model=HighlightsVault)
    def save_to_vault(doc_id: int) -> dict:
        return to_vault(doc_id)

    @router.post("/time", response_model=PageTimeAdded)
    def add_page_time(doc_id: int, body: PageTimeIn) -> dict:
        return {"credited_ms": run(lambda: page_time.add(state.conn, clock, doc_id, body.page, body.ms))}

    @router.get("/strip", response_model=PageStrip)
    def page_strip(doc_id: int) -> dict:
        return run(lambda: page_time.strip(state.conn, doc_id))

    @router.post("/pyqs", response_model=pyq_relevance.RangeOut)
    def range_pyqs(
        doc_id: int,
        response: Response,
        body: RangePyqsIn,
    ) -> pyq_relevance.RangeOut:
        response.headers["Cache-Control"] = "no-store"
        if not body.confirmed:
            raise HTTPException(422, "Confirm the loaded edition range before checking.")
        if not 0 <= body.end_page - body.start_page < READER_MAX_PAGES:
            raise HTTPException(422, "Choose at most 12 consecutive pages in order.")

        def summary(roster) -> pyq_relevance.RangeOut:
            return pyq_relevance.in_range(
                state.conn, doc_id, body.book_sha256, body.start_page, body.end_page, roster=roster
            )

        def load() -> pyq_relevance.RangeOut:
            if get_document(state.conn, doc_id) is None:
                raise KeyError(doc_id)
            try:
                with authority_write(state.conn):
                    return summary(
                        source_reference.reference_roster(state.conn, available=state.ontology_available)
                    )
            except source_reference.RosterIntegrityConflict:
                state.invalidate_ontology()
                return summary(None)

        try:
            return run(load)
        except RangeUnavailable as error:
            raise HTTPException(409, str(error)) from error
        except (sqlite3.Error, RuntimeError) as error:
            raise HTTPException(503, "Linked PYQs are unavailable; reload before retrying.") from error

    return router
