"""Authenticated local routes for complete practice papers."""

from collections.abc import Callable
from typing import Literal, TypeVar
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.pyq import full_exam
from jarvis.pyq.service import PyqError
from jarvis.state import AppState

Choice = Literal["a", "b", "c", "d"]


class FullExamSpecIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    year: int = Field(ge=2016, le=2099)
    paper: Literal["gs-paper-1", "csat"]
    series: Literal["A", "B", "C", "D"]
    question_count: int = Field(ge=1, le=100)
    duration_seconds: int = Field(ge=1, le=21_600)
    correct_points: str = Field(min_length=1, max_length=9)
    wrong_deduction: str = Field(min_length=1, max_length=9)

    def spec(self) -> full_exam.ExamSpec:
        return full_exam.ExamSpec(**self.model_dump(include=set(FullExamSpecIn.model_fields)))


class FullExamStartIn(FullExamSpecIn):
    preview_id: str = Field(pattern=r"^[a-f0-9]{64}$")


class FullExamStrategyIn(FullExamSpecIn):
    attempts_a: int = Field(ge=0, le=100)
    attempts_b: int = Field(ge=0, le=100)


class FullExamChoiceIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    choice: Choice | None
    expected_version: int = Field(ge=0, le=2**31)


class FullExamPreviewOut(BaseModel):
    eligible: int
    expected: int
    can_start: bool
    preview_id: str
    reason: str | None


class FullExamItemOut(BaseModel):
    position: int
    number: int
    page: int
    question_id: str
    stem: str
    options: list[str]
    choice: Choice | None


class FullExamResultOut(BaseModel):
    correct: int
    incorrect: int
    skipped: int
    points: str
    max_points: str


class FullExamRunOut(BaseModel):
    run_id: str
    version: int
    spec: FullExamSpecIn
    started_at: str
    expires_at: str
    finished_at: str | None
    status: Literal["active", "finished", "timed_out", "invalidated"]
    blocked_reason: str | None
    result: FullExamResultOut | None
    items: list[FullExamItemOut]


class FullExamChoiceOut(BaseModel):
    run_id: str
    version: int
    position: int
    choice: Choice | None


class FullExamHistoryOut(BaseModel):
    status: Literal["hypothetical", "insufficient_history"]
    editions: int
    receipts_scanned: int
    receipt_scan_limit: int
    correct: int
    attempted: int
    a_attempted: int
    b_attempted: int
    historical_accuracy: str | None = None
    a_expected_points: str | None = None
    b_expected_points: str | None = None
    difference: str | None = None


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


T = TypeVar("T")


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq/full-exams", tags=["pyq"], dependencies=[Depends(_no_store)])

    def local(action: Callable[[], T]) -> T:
        with state.lock:
            try:
                return action()
            except full_exam.ExamConflict as exc:
                raise HTTPException(409, str(exc)) from None
            except PyqError as exc:
                raise HTTPException(422, str(exc)) from None
            except KeyError:
                raise HTTPException(404, "No saved full paper with that ID.") from None

    @router.get("/current", response_model=FullExamRunOut | None)
    def current() -> dict | None:
        return local(lambda: full_exam.current(state.conn))

    @router.post("/preview", response_model=FullExamPreviewOut)
    def preview(body: FullExamSpecIn) -> dict:
        return local(lambda: full_exam.preview(state.conn, body.spec()))

    @router.post("", response_model=FullExamRunOut)
    def start(body: FullExamStartIn) -> dict:
        return local(lambda: full_exam.start(state.conn, body.spec(), body.preview_id))

    @router.put("/{run_id}/choices/{position}", response_model=FullExamChoiceOut)
    def choose(run_id: UUID, position: int, body: FullExamChoiceIn) -> dict:
        return local(
            lambda: full_exam.choose(
                state.conn, str(run_id), position, body.choice, expected_version=body.expected_version
            )
        )

    @router.post("/{run_id}/finish", response_model=FullExamRunOut)
    def finish(run_id: UUID) -> dict:
        return local(lambda: full_exam.finish(state.conn, str(run_id)))

    @router.post("/strategy", response_model=FullExamHistoryOut, response_model_exclude_none=True)
    def strategy(body: FullExamStrategyIn) -> dict:
        return local(lambda: full_exam.strategy(state.conn, body.spec(), body.attempts_a, body.attempts_b))

    return router
