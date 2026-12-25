"""The unscored application part of a recall gate."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.gate.application import ApplicationPart
from jarvis.state import AppState
from jarvis.study.sessions import SessionConflict


class ApplicationAnswer(BaseModel):
    question_id: int
    correct: bool
    chosen_index: int
    answer_index: int
    explanation: str
    source_quote: str


class ApplicationQuestion(BaseModel):
    id: int
    kind: Literal["application", "blank"]
    stem: str
    options: list[str]
    page: int
    ordinal: int
    answer: ApplicationAnswer | None


class ApplicationOut(BaseModel):
    session_id: int
    state: Literal["none", "preparing", "ready"]
    target: int
    questions: list[ApplicationQuestion]
    note: str | None


class ApplicationAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    chosen_index: int = Field(ge=0, le=3)


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except SessionConflict as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/sessions/{session_id}/gate/application", tags=["gate"])
    part = ApplicationPart(state)

    @router.post("", response_model=ApplicationOut)
    def prepare(session_id: int) -> dict:
        """Start or check the part. It answers at once, so the scored gate never waits for a model."""
        with _http_errors():
            return part.ensure(session_id)

    @router.post("/{question_id}/answer", response_model=ApplicationAnswer)
    def answer(session_id: int, question_id: int, body: ApplicationAnswerIn) -> dict:
        with _http_errors():
            return part.answer(session_id, question_id, body.chosen_index)

    @router.post("/{question_id}/report", status_code=204)
    def report(session_id: int, question_id: int) -> None:
        with _http_errors():
            part.report(session_id, question_id)

    return router
