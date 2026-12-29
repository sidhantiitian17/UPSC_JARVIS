"""Interview preparation: answer review, private profile, home-state facts and opinion drafts."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path
from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints

from jarvis.interview import home_facts, opinion_drafts, profile
from jarvis.interview.review import (
    MAX_ANSWER,
    InterviewAnswerItem,
    InterviewAnswerOut,
    ReviewConflict,
    shared_reviews,
)
from jarvis.llm.client import AIUnavailable
from jarvis.mains.opinion_bank import Conflict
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
    except (ReviewConflict, home_facts.FactConflict, opinion_drafts.DraftConflict, Conflict) as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview", tags=["interview"])
    reviews = shared_reviews(state)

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

    @router.get("/profile", response_model=profile.InterviewProfileOut)
    def read_profile() -> profile.InterviewProfileOut:
        with state.lock:
            return profile.read_profile(state.conn)

    @router.put("/profile", response_model=profile.InterviewProfileOut)
    def save_profile(body: profile.InterviewProfileIn) -> profile.InterviewProfileOut:
        with state.lock:
            return profile.save_profile(state.conn, body)

    @router.delete("/profile", status_code=204)
    def delete_profile() -> None:
        """Removes the profile and every question made from it. Home-state facts stay."""
        with state.lock:
            profile.delete_profile(state.conn)

    @router.get("/profile/questions", response_model=profile.LikelyQuestions)
    def questions() -> profile.LikelyQuestions:
        with state.lock:
            return profile.likely_questions(state.conn)

    @router.post("/profile/questions", response_model=profile.LikelyQuestions)
    def ai_questions() -> profile.LikelyQuestions:
        """Add AI questions through the study gateway. Without AI the note says why."""
        try:
            return profile.add_ai_questions(state)
        except AIUnavailable as error:
            with state.lock:
                return profile.likely_questions(state.conn, error.message)

    @router.get("/home-facts", response_model=home_facts.HomeFacts)
    def facts() -> home_facts.HomeFacts:
        with state.lock:
            return home_facts.read_facts(state.conn)

    @router.post("/home-facts", response_model=home_facts.HomeFact, status_code=201)
    def add_fact(body: home_facts.HomeFactIn) -> home_facts.HomeFact:
        with _http_errors(), state.lock:
            return home_facts.add_fact(state.conn, body)

    @router.put("/home-facts/{fact_id}", response_model=home_facts.HomeFact)
    def change_fact(fact_id: RowId, body: home_facts.HomeFactIn) -> home_facts.HomeFact:
        with _http_errors(), state.lock:
            return home_facts.change_fact(state.conn, fact_id, body)

    @router.put("/home-facts/{fact_id}/tick", response_model=home_facts.HomeFact)
    def tick_fact(fact_id: RowId, body: home_facts.HomeFactTick) -> home_facts.HomeFact:
        with _http_errors(), state.lock:
            return home_facts.tick_fact(state.conn, fact_id, body.checked)

    @router.delete("/home-facts/{fact_id}", status_code=204)
    def delete_fact(fact_id: RowId) -> None:
        with _http_errors(), state.lock:
            home_facts.delete_fact(state.conn, fact_id)

    @router.get("/opinion-drafts", response_model=list[opinion_drafts.OpinionDraft])
    def drafts() -> list[opinion_drafts.OpinionDraft]:
        with state.lock:
            return opinion_drafts.list_drafts(state.conn)

    @router.post("/opinion-drafts", response_model=opinion_drafts.OpinionDraft, status_code=201)
    def start_draft(body: opinion_drafts.OpinionDraftIn) -> opinion_drafts.OpinionDraft:
        with _http_errors():
            return opinion_drafts.start_draft(state, body)

    @router.post("/opinion-drafts/{draft_id}/keep", response_model=opinion_drafts.OpinionDraft)
    def keep_draft(draft_id: RowId, body: opinion_drafts.OpinionKeepIn) -> opinion_drafts.OpinionDraft:
        with _http_errors(), state.lock:
            return opinion_drafts.keep_draft(state.conn, draft_id, body)

    @router.delete("/opinion-drafts/{draft_id}", status_code=204)
    def delete_draft(draft_id: RowId) -> None:
        with _http_errors(), state.lock:
            opinion_drafts.delete_draft(state.conn, draft_id)

    return router
