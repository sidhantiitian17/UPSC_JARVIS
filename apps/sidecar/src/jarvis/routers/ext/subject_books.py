"""Books of a subject, the same topic in each, line bookmarks and doubts (specs/subject-books.feature)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import highlights, reader_lines, subject_answer, subject_books
from jarvis.library.service import LibraryError
from jarvis.state import AppState

DocId = Annotated[int, Field(ge=1, le=2**63 - 1)]
Page = Annotated[int, Field(ge=1, le=100_000)]
Sha = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
LineId = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]
ShelfId = Annotated[int, Path(ge=1, le=2**63 - 1)]


class Body(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class ShelfIn(Body):
    name: str = Field(min_length=1, max_length=60)
    document_ids: list[DocId] = Field(max_length=subject_books.MAX_BOOKS)


class PlacesIn(Body):
    document_id: DocId
    page: Page
    focus: str = Field(default="", max_length=subject_books.MAX_FOCUS)
    book_id: DocId


class SubjectAskIn(Body):
    document_id: DocId
    page: Page
    focus: str = Field(default="", max_length=subject_books.MAX_FOCUS)
    line: str = Field(default="", max_length=highlights.MAX_QUOTE)
    question: str = Field(default="", max_length=reader_lines.MAX_QUESTION)
    book_ids: list[DocId] = Field(max_length=subject_books.MAX_BOOKS - 1)


class LineIn(Body):
    document_id: DocId
    book_sha256: Sha
    page: Page
    quote: str = Field(min_length=1, max_length=highlights.MAX_QUOTE)
    occurrence: int = Field(ge=0, le=10_000)
    kind: reader_lines.Kind
    question: str = Field(default="", max_length=reader_lines.MAX_QUESTION)
    answer: list[subject_answer.AnswerPoint] = Field(default=[], max_length=8)


class LineDoneIn(Body):
    version: int = Field(ge=1)
    done: bool


class LineDeleteIn(Body):
    version: int = Field(ge=1)


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/subject-books", tags=["subject books"])
    finder = subject_books.TopicFinder(state.lock)

    def run(work):
        try:
            return work()
        except KeyError as error:
            raise HTTPException(404, "This book, subject or line no longer exists.") from error
        except (subject_books.ShelfConflict, highlights.HighlightConflict) as error:
            raise HTTPException(409, str(error)) from error
        except LibraryError as error:
            raise HTTPException(422, str(error)) from error

    def locked(work):
        with state.lock:
            return run(work)

    @router.get("", response_model=list[subject_books.Shelf])
    def list_subject_books():
        return locked(lambda: subject_books.shelves(state.conn))

    @router.post("", response_model=list[subject_books.Shelf])
    def add_subject(body: ShelfIn):
        def work():
            subject_books.save(state.conn, None, body.name, body.document_ids)
            return subject_books.shelves(state.conn)

        return locked(work)

    @router.put("/{shelf_id}", response_model=list[subject_books.Shelf])
    def change_subject(shelf_id: ShelfId, body: ShelfIn):
        def work():
            subject_books.save(state.conn, shelf_id, body.name, body.document_ids)
            return subject_books.shelves(state.conn)

        return locked(work)

    @router.delete("/{shelf_id}", response_model=list[subject_books.Shelf])
    def delete_subject(shelf_id: ShelfId):
        def work():
            subject_books.remove(state.conn, shelf_id)
            return subject_books.shelves(state.conn)

        return locked(work)

    @router.post("/places", response_model=subject_books.BookPlaces)
    def same_topic_places(body: PlacesIn, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: finder.places(state.conn, body.document_id, body.page, body.focus, body.book_id))

    @router.post("/ask", response_model=subject_answer.SubjectAnswer)
    def ask_subject_books(body: SubjectAskIn, response: Response):
        response.headers["Cache-Control"] = "no-store"
        others = [doc for doc in dict.fromkeys(body.book_ids) if doc != body.document_id]
        ask = subject_answer.Ask(
            document_id=body.document_id,
            page=body.page,
            focus=body.focus,
            line=body.line,
            question=" ".join(body.question.split()),
        )
        return run(lambda: subject_answer.answer(state, finder, ask, others))

    @router.get("/lines", response_model=list[reader_lines.ReaderLine])
    def list_lines():
        return locked(lambda: reader_lines.listing(state.conn))

    @router.post("/lines", response_model=reader_lines.ReaderLine)
    def add_line(body: LineIn):
        values = {name: getattr(body, name) for name in LineIn.model_fields}
        return locked(lambda: reader_lines.add(state.conn, **values))

    @router.put("/lines/{line_id}", response_model=reader_lines.ReaderLine)
    def mark_line(line_id: LineId, body: LineDoneIn):
        return locked(lambda: reader_lines.mark(state.conn, line_id, body.version, done=body.done))

    @router.delete("/lines/{line_id}", response_model=list[reader_lines.ReaderLine])
    def delete_line(line_id: LineId, body: LineDeleteIn):
        def work():
            reader_lines.remove(state.conn, line_id, body.version)
            return reader_lines.listing(state.conn)

        return locked(work)

    return router
