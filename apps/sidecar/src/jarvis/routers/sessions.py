from __future__ import annotations

import asyncio
from datetime import date
from typing import Annotated, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.gate.scoring import awaiting_gate_session_id
from jarvis.library import annotations, study_cards
from jarvis.llm.client import AIUnavailable
from jarvis.llm.json_wire import load_wire_json
from jarvis.llm.local_setup import HOSTED_TAG
from jarvis.routers.review_access import review_access
from jarvis.state import AppState
from jarvis.study import session_flashcards, session_log
from jarvis.study.quality import PauseLog, Quality
from jarvis.study.session_range import RangeUnavailable
from jarvis.study.sessions import (
    SessionConflict,
    SessionError,
    active_session,
    cancel_session,
    end_session,
    session_view,
    set_manual_tags,
    start_session,
)


class Point(BaseModel):
    chunk_id: int
    page: int
    ordinal: int


class TagOut(BaseModel):
    id: str
    title: str


class BudgetAlert(BaseModel):
    node_id: str
    title: str
    sources: int


class SessionOut(BaseModel):
    id: int
    document_id: int
    document_title: str
    status: str
    started_at: str
    ended_at: str | None
    focused_seconds: int
    start: Point | None
    end: Point | None
    tags: list[TagOut]
    needs_tagging: bool
    source_budget: list[BudgetAlert]
    quality: Quality | None = None


# SQLite integers are signed 64-bit; a larger id cannot exist and must not reach a query.
Id = Annotated[int, Field(le=2**63 - 1)]
PathId = Annotated[int, Path(le=2**63 - 1)]


class StartIn(BaseModel):
    document_id: Id
    start_chunk_id: Id


class EndIn(BaseModel):
    end_chunk_id: Id
    focused_seconds: int | None = Field(default=None, ge=0, le=86400)
    pauses: PauseLog | None = None
    """Left out when no focus timer ran for this session; its quality is then "not recorded"."""


class TagsIn(BaseModel):
    node_ids: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(max_length=10)


class LogBook(BaseModel):
    id: int
    title: str


class LogEntry(BaseModel):
    id: int
    document_id: int
    document_title: str
    started_at: str
    ended_at: str | None
    start_page: int | None
    end_page: int | None
    topics: list[TagOut]
    focused_seconds: int
    result: session_log.Result
    gate_correct: int | None
    gate_total: int | None
    can_retag: bool
    quality: Quality


class StudyLogOut(BaseModel):
    total: int
    sessions: list[LogEntry]
    books: list[LogBook]
    """Every book in the log, whatever the filter is."""
    topics: list[TagOut]


class StudyLogCsv(BaseModel):
    csv: str
    sessions: int


def _log_filter(
    document_id: Annotated[int | None, Query(le=2**63 - 1)] = None,
    node_id: Annotated[str | None, Query(max_length=200)] = None,
    result: session_log.Result | None = None,
    first_day: date | None = None,
    last_day: date | None = None,
) -> session_log.LogFilter:
    return session_log.LogFilter(document_id, node_id, result, first_day, last_day)


LogFilter = Annotated[session_log.LogFilter, Depends(_log_filter)]

_PRIVATE = {"Cache-Control": "no-store"}
_FlashcardBody = TypeVar("_FlashcardBody", bound=BaseModel)


async def _strict_flashcard_request(request: Request, model: type[_FlashcardBody]) -> _FlashcardBody:
    # No declared FastAPI body model on this route: actual wire bytes are
    # bounded before JSON parsing, including otherwise valid whitespace.
    raw = bytearray()
    try:
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            raise ValueError
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(raw) + len(chunk) > 4096:
                    raise ValueError
                raw.extend(chunk)
        return model.model_validate(load_wire_json(raw.decode("utf-8", errors="strict")))
    except (ValueError, TypeError, RecursionError, TimeoutError, ClientDisconnect):
        raise HTTPException(422, "Invalid or oversized flashcard confirmation.", headers=_PRIVATE) from None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/sessions", tags=["sessions"])

    def mapped(fn):  # maps service errors onto HTTP statuses
        try:
            return fn()
        except KeyError as e:
            raise HTTPException(status_code=404, detail="session not found") from e
        except SessionConflict as e:
            raise HTTPException(
                status_code=409, detail={"message": str(e), "session_id": e.session_id}
            ) from e
        except SessionError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    def guarded(fn):
        def locked():
            with state.lock:
                return fn()

        return mapped(locked)

    @router.get("", response_model=StudyLogOut)
    def log(
        chosen: LogFilter,
        response: Response,
        limit: Annotated[int, Query(ge=1, le=100)] = 25,
        offset: Annotated[int, Query(ge=0, le=10_000_000)] = 0,
    ) -> dict:
        response.headers.update(_PRIVATE)
        return guarded(lambda: session_log.page(state.conn, chosen, limit, offset))

    @router.get("/export", response_model=StudyLogCsv)
    def export(chosen: LogFilter, response: Response) -> dict:
        response.headers.update(_PRIVATE)
        return guarded(lambda: session_log.export_csv(state.conn, chosen))

    @router.get("/active", response_model=SessionOut | None)
    def active() -> dict | None:
        return guarded(lambda: active_session(state.conn))

    @router.get("/awaiting-gate", response_model=SessionOut | None)
    def awaiting_gate() -> dict | None:
        def find() -> dict | None:
            sid = awaiting_gate_session_id(state.conn)
            return session_view(state.conn, sid) if sid else None

        return guarded(find)

    @router.post("", response_model=SessionOut)
    def start(body: StartIn) -> dict:
        return guarded(lambda: start_session(state.conn, body.document_id, body.start_chunk_id))

    @router.post("/{session_id}/end", response_model=SessionOut)
    def end(session_id: PathId, body: EndIn) -> dict:
        # end_session takes the lock itself, so a slow tagging model does not stall other requests.
        return mapped(
            lambda: end_session(
                state.conn,
                state.llm,
                session_id,
                body.end_chunk_id,
                body.focused_seconds,
                pauses=body.pauses,
                lock=state.lock,
            )
        )

    def current_flashcards(session_id: PathId) -> session_flashcards.SessionFlashcards:
        try:
            with review_access(state):
                state.conn.execute("begin")
                try:
                    return session_flashcards.preview(state.conn, session_id)
                finally:
                    state.conn.execute("rollback")
        except KeyError as exc:
            raise HTTPException(404, "Session not found.", headers=_PRIVATE) from exc
        except RangeUnavailable as exc:
            raise HTTPException(409, str(exc), headers=_PRIVATE) from exc
        except HTTPException as exc:
            exc.headers = {**(exc.headers or {}), **_PRIVATE}
            raise

    @router.get("/{session_id}/flashcards", response_model=session_flashcards.SessionFlashcards)
    def preview_flashcards(session_id: PathId, response: Response) -> session_flashcards.SessionFlashcards:
        response.headers.update(_PRIVATE)
        return current_flashcards(session_id)

    @router.post(
        "/{session_id}/flashcards/suggest",
        response_model=session_flashcards.SuggestedSessionFlashcards,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": session_flashcards.SuggestSessionFlashcards.model_json_schema()
                    }
                },
            }
        },
    )
    async def suggest_flashcards(
        session_id: PathId, request: Request, response: Response
    ) -> session_flashcards.SuggestedSessionFlashcards:
        response.headers.update(_PRIVATE)
        body = await _strict_flashcard_request(request, session_flashcards.SuggestSessionFlashcards)
        if body.confirmed is not True:
            raise HTTPException(400, "Ask explicitly before using the local model.", headers=_PRIVATE)
        return await run_in_threadpool(run_flashcard_suggestion, session_id, body)

    def run_flashcard_suggestion(
        session_id: int, body: session_flashcards.SuggestSessionFlashcards
    ) -> session_flashcards.SuggestedSessionFlashcards:
        task = session_flashcards.TASK
        batch = current_flashcards(session_id)
        if body.range_digest != batch.range_digest or body.preview_ids != [
            card.preview_id for card in batch.cards
        ]:
            raise HTTPException(409, "The flashcard preview changed. Preview it again.", headers=_PRIVATE)

        def safe_local_task() -> bool:
            routing = state.routing
            options = routing.tasks.get(task)
            # The setup form rejects hosted Ollama tags. Hand-edited routing can
            # bypass that form, so this privacy boundary also refuses such a ladder.
            return options is not None and not any(
                HOSTED_TAG.search(step.model)
                and routing.providers[step.provider].allows_local_only
                and routing.providers[step.provider].is_enabled
                for step in options.ladder
            )

        with state.lock:
            llm = state.llm
            enabled = not state.ai_policy.blocked() and not state.ai_policy.offline()
            configured = safe_local_task()

        def require_unchanged() -> None:
            if current_flashcards(session_id) != batch:
                raise HTTPException(409, "The flashcard preview changed. Preview it again.", headers=_PRIVATE)

        def before_dispatch() -> None:
            require_unchanged()
            with state.lock:
                if (
                    state.ai_policy.blocked()
                    or state.ai_policy.offline()
                    or state.llm is not llm
                    or not safe_local_task()
                ):
                    raise AIUnavailable(task, "local_only")
                if any(
                    secret in card.stem or secret in card.source_quote
                    for secret in state.secrets.values()
                    for card in batch.cards
                ):
                    raise AIUnavailable(task, "contains_secret")

        selected = None
        if enabled and configured:
            selected = session_flashcards.select_cards(llm, batch, before_dispatch)
            require_unchanged()  # Never return proof or text for an edition changed during model work.
            with state.lock:
                if (
                    state.ai_policy.blocked()
                    or state.ai_policy.offline()
                    or state.llm is not llm
                    or not safe_local_task()
                ):
                    selected = None
        return session_flashcards.SuggestedSessionFlashcards(
            **batch.model_dump(exclude={"cards"}),
            cards=selected or batch.cards,
            selection="local_ai" if selected else "deterministic",
        )

    @router.post(
        "/{session_id}/flashcards/save",
        response_model=study_cards.SavedStudyCard,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": session_flashcards.SaveSessionFlashcard.model_json_schema()
                    }
                },
            }
        },
    )
    async def save_flashcard(
        session_id: PathId, request: Request, response: Response
    ) -> study_cards.SavedStudyCard:
        response.headers.update(_PRIVATE)
        body = await _strict_flashcard_request(request, session_flashcards.SaveSessionFlashcard)
        return await run_in_threadpool(run_save_flashcard, session_id, body)

    def run_save_flashcard(
        session_id: int, body: session_flashcards.SaveSessionFlashcard
    ) -> study_cards.SavedStudyCard:
        if body.confirmed is not True:
            raise HTTPException(
                400, "Explicit owner confirmation is required for this card.", headers=_PRIVATE
            )
        try:
            with review_access(state):
                return session_flashcards.save(state.conn, session_id, body)
        except KeyError as exc:
            raise HTTPException(404, "Session or source card not found.", headers=_PRIVATE) from exc
        except (RangeUnavailable, annotations.AnnotationConflict, ValueError) as exc:
            raise HTTPException(409, str(exc), headers=_PRIVATE) from exc
        except HTTPException as exc:
            exc.headers = {**(exc.headers or {}), **_PRIVATE}
            raise

    @router.put("/{session_id}/tags", response_model=SessionOut)
    def tags(session_id: PathId, body: TagsIn) -> dict:
        return guarded(lambda: set_manual_tags(state.conn, session_id, body.node_ids))

    @router.post("/{session_id}/cancel", response_model=SessionOut)
    def cancel(session_id: PathId) -> dict:
        return guarded(lambda: cancel_session(state.conn, session_id))

    return router
