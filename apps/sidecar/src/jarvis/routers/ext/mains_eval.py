"""Checks and AI feedback for submitted Mains answers and for essays."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from jarvis.mains.evaluation import MAX_TEXT, EvaluationItem, EvaluationOut, Evaluator
from jarvis.mains.practice import PracticeConflict
from jarvis.state import AppState

RowId = Annotated[int, Path(ge=1, le=2**63 - 1)]


class EssayCheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    answer: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TEXT)]

    @field_validator("prompt", "answer")
    @classmethod
    def readable(cls, text: str) -> str:
        if any(ord(char) < 32 and char not in "\t\n\r" for char in text):
            raise ValueError("Use readable text.")
        text.encode("utf-8", errors="strict")
        return text


class EvaluationList(BaseModel):
    essays: list[EvaluationItem] = Field(max_length=50)


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except PracticeConflict as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mains/evaluations", tags=["mains"])
    evaluator = Evaluator(state)

    @router.get("/attempts/{attempt_id}", response_model=EvaluationOut)
    def attempt(attempt_id: RowId) -> EvaluationOut:
        """Code checks, and the saved AI feedback if there is any. Sends nothing."""
        with _http_errors():
            return evaluator.attempt(attempt_id)

    @router.post("/attempts/{attempt_id}", response_model=EvaluationOut)
    def start_attempt(attempt_id: RowId) -> EvaluationOut:
        """Start AI feedback in the background; read it with GET."""
        with _http_errors():
            return evaluator.start_attempt(attempt_id)

    @router.get("/essays", response_model=EvaluationList)
    def essays() -> EvaluationList:
        return EvaluationList(essays=evaluator.essays())

    @router.post("/essays", response_model=EvaluationOut)
    def add_essay(body: EssayCheckIn) -> EvaluationOut:
        """Save an essay on this PC and run the code checks. Sends nothing."""
        return evaluator.add_essay(body.prompt, body.answer)

    @router.get("/{evaluation_id}", response_model=EvaluationOut)
    def get(evaluation_id: RowId) -> EvaluationOut:
        with _http_errors():
            return evaluator.get(evaluation_id)

    @router.post("/{evaluation_id}/feedback", response_model=EvaluationOut)
    def start(evaluation_id: RowId) -> EvaluationOut:
        with _http_errors():
            return evaluator.start(evaluation_id)

    @router.delete("/{evaluation_id}", status_code=204)
    def delete(evaluation_id: RowId) -> None:
        with _http_errors():
            evaluator.delete(evaluation_id)

    return router
