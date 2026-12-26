"""Authenticated ephemeral synthetic CSAT practice endpoints."""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict

from jarvis.csat.sessions import SessionStore

Topic = Literal[
    "mixed",
    "percentages",
    "ratios",
    "work",
    "averages",
    "ordering",
    "reading",
    "syllogisms",
    "number_series",
    "data_interpretation",
]
Choice = Literal["a", "b", "c", "d"]


class CsatStartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    topic: Topic
    size: Literal[5, 10]


class CsatChoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choice: Choice


class CsatItemOut(BaseModel):
    position: int
    topic: Topic
    prompt: str
    options: list[str]
    answered: bool


class CsatSessionOut(BaseModel):
    session_id: str
    topic: Topic
    size: Literal[5, 10]
    seconds_until_expiry: int
    items: list[CsatItemOut]


class CsatReceiptOut(BaseModel):
    session_id: str
    position: int
    choice: Choice
    correct_choice: Choice
    outcome: Literal["correct", "incorrect"]
    worked_steps: list[str]


class CsatHistoryEntryOut(BaseModel):
    session_id: str
    topic: Topic
    size: Literal[5, 10]
    answered: int
    correct: int
    incorrect: int
    accuracy_pct: int | None
    completed: bool


class CsatTopicSummaryOut(BaseModel):
    topic: Topic
    sets: int
    answered: int
    correct: int
    accuracy_pct: int | None


class CsatHistoryOut(BaseModel):
    entries: list[CsatHistoryEntryOut]
    by_topic: list[CsatTopicSummaryOut]
    note: str


def build_router() -> APIRouter:
    router = APIRouter(prefix="/csat", tags=["csat"])
    store = SessionStore()

    def read(fn):
        try:
            return fn()
        except KeyError as e:
            raise HTTPException(
                status_code=404, detail="Session expired or the requested receipt is not available."
            ) from e
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    @router.get("/history", response_model=CsatHistoryOut)
    def history() -> dict:
        return store.history()

    @router.get("/sessions/current", response_model=CsatSessionOut | None)
    def current() -> dict | None:
        return store.current()

    @router.post("/sessions", response_model=CsatSessionOut)
    def start(body: CsatStartIn) -> dict:
        return read(lambda: store.start(body.topic, body.size))

    @router.get("/sessions/{session_id}", response_model=CsatSessionOut)
    def view(session_id: UUID) -> dict:
        return read(lambda: store.view(str(session_id)))

    @router.post("/sessions/{session_id}/answers/{position}", response_model=CsatReceiptOut)
    def submit(session_id: UUID, position: int, body: CsatChoiceIn) -> dict:
        return read(lambda: store.submit(str(session_id), position, body.choice))

    @router.get("/sessions/{session_id}/answers/{position}", response_model=CsatReceiptOut)
    def receipt(session_id: UUID, position: int) -> dict:
        return read(lambda: store.receipt(str(session_id), position))

    return router
