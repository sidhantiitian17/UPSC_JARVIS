"""Past questions worth a second look. No choice, answer or score leaves these routes."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter
from pydantic import AwareDatetime, BaseModel, ConfigDict

from jarvis.pyq import second_look
from jarvis.state import AppState


class Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class QuestionOut(Out):
    id: str
    stem: str
    year: int


class SureMistakeOut(QuestionOut):
    day: date


class PlaceOut(Out):
    document_id: int
    page: int
    title: str


class TopicOut(Out):
    node_id: str | None
    title: str | None
    questions: list[QuestionOut]
    place: PlaceOut | None


class AfterMockOut(Out):
    id: str
    kind: Literal["mini", "full"]
    title: str
    finished_at: AwareDatetime
    topics: list[TopicOut]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq/second-look", tags=["pyq"])

    @router.get("/sure-mistakes", response_model=list[SureMistakeOut])
    def sure() -> list[dict]:
        with state.lock:
            return second_look.sure_mistakes(state.conn, datetime.now(UTC))

    @router.get("/after-mock", response_model=AfterMockOut | None)
    def after_mock() -> dict | None:
        with state.lock:
            mock = second_look.latest_mock(state.conn, datetime.now(UTC))
            if mock is None:
                return None
            found = second_look.topics(state.conn, mock)
        return {**vars(mock), "topics": found} if found else None

    return router
