"""Highlights on the page, time per page, and the PYQs of a page range (specs/reader-marks.feature)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import annotations, highlights
from jarvis.state import AppState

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


class HighlightDeleted(BaseModel):
    deleted: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/reader-marks/documents/{doc_id}", tags=["reader marks"])

    def run(work):
        try:
            with state.lock:
                return work()
        except KeyError as error:
            raise HTTPException(404, "This book or highlight no longer exists.") from error
        except highlights.HighlightConflict as error:
            raise HTTPException(409, str(error)) from error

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
        return {"highlight": run(lambda: highlights.create(state.conn, doc_id, **body.model_dump()))}

    @router.put("/highlights/{highlight_id}", response_model=HighlightSaved)
    def edit_highlight(doc_id: int, highlight_id: HighlightId, body: HighlightNoteIn) -> dict:
        return {
            "highlight": run(
                lambda: highlights.update_note(state.conn, doc_id, highlight_id, body.version, body.note)
            )
        }

    @router.delete("/highlights/{highlight_id}", response_model=HighlightDeleted)
    def delete_highlight(doc_id: int, highlight_id: HighlightId, body: HighlightDeleteIn) -> dict:
        run(lambda: highlights.remove(state.conn, doc_id, highlight_id, body.version))
        return {"deleted": True}

    return router
