"""Typed authenticated local interview evidence, never a model call."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from jarvis.interview.context import ContextUnavailable, read_context
from jarvis.state import AppState

SignalKind = Literal["checked_study", "pyq_mistakes", "due_reviews", "mains_submissions", "reviewed_ca"]


class InterviewSignal(BaseModel):
    kind: SignalKind
    count: int


class InterviewTopic(BaseModel):
    id: str
    title: str
    signals: list[InterviewSignal]


class InterviewEvidence(BaseModel):
    kind: SignalKind
    observed: int
    mapped: int
    unmapped: int


class InterviewContext(BaseModel):
    context_revision: str
    roster_available: bool
    window_days: int
    topics: list[InterviewTopic]
    evidence: list[InterviewEvidence]
    omitted_topics: int


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview", tags=["interview"])

    @router.get("/context", response_model=InterviewContext)
    def context(response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        try:
            return read_context(state)
        except ContextUnavailable:
            raise HTTPException(
                503, "Interview context unavailable.", headers={"Cache-Control": "no-store"}
            ) from None

    return router
