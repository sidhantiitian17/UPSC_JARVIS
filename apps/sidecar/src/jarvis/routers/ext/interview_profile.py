"""Interview preparation: answer review, private profile, home-state facts and opinion drafts."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path
from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints

from jarvis.interview.review import (
    MAX_ANSWER,
    AnswerReviews,
    InterviewAnswerItem,
    InterviewAnswerOut,
    ReviewConflict,
)
from jarvis.state import AppState

RowId = Annotated[int, Path(ge=1, le=2**63 - 1)]


def _readable(text: str) -> str:
    if any(ord(char) < 32 and char not in "\t\n\r" for char in text):
        raise ValueError("Use readable text.")
    text.encode("utf-8", errors="strict")
    return text


class InterviewAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=500),
        AfterValidator(_readable),
    ]
    answer: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_ANSWER),
        AfterValidator(_readable),
    ]
    source: Literal["typed", "spoken"] = "typed"


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except ReviewConflict as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview", tags=["interview"])
    reviews = AnswerReviews(state)

    @router.get("/answers", response_model=list[InterviewAnswerItem])
    def answers() -> list[InterviewAnswerItem]:
        return reviews.items()

    @router.post("/answers", response_model=InterviewAnswerOut, status_code=201)
    def add_answer(body: InterviewAnswerIn) -> InterviewAnswerOut:
        """Save a typed or transcribed answer on this PC and run the code checks. Sends nothing."""
        return reviews.add(body.question, body.answer, body.source)

    @router.get("/answers/{answer_id}", response_model=InterviewAnswerOut)
    def answer(answer_id: RowId) -> InterviewAnswerOut:
        with _http_errors():
            return reviews.get(answer_id)

    @router.post("/answers/{answer_id}/review", response_model=InterviewAnswerOut)
    def review(answer_id: RowId) -> InterviewAnswerOut:
        """Start the AI readings in the background; read the result with GET."""
        with _http_errors():
            return reviews.start(answer_id)

    @router.delete("/answers/{answer_id}", status_code=204)
    def delete_answer(answer_id: RowId) -> None:
        with _http_errors():
            reviews.delete(answer_id)

    return router
