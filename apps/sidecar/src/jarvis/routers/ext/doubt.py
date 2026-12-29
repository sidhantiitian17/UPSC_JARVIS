"""A doubt, spoken or typed: a hint that saves nothing, then the saved answer of Ask Jarvis in Hinglish."""

from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import Field

from jarvis.ask.service import AskError
from jarvis.doubt import service
from jarvis.routers.ext.ask import AskQuestionIn
from jarvis.state import AppState

Term = Annotated[str, Field(pattern=service.TERM)]


class DoubtIn(AskQuestionIn):
    chat_id: None = None  # a doubt is always its own question


class DoubtAnswerIn(DoubtIn):
    terms: list[Term] | None = Field(
        default=None,
        max_length=service.MAX_TERMS,
        description="The English words of the hint. Leave out when no hint was asked for.",
    )


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/doubt", tags=["doubt"])

    @router.post("/hint", response_model=service.DoubtHint)
    def doubt_hint(body: DoubtIn):
        return service.give_hint(state, body.question)

    @router.post("/answer", response_model=service.DoubtAnswer)
    def doubt_answer(body: DoubtAnswerIn):
        try:
            return service.give_answer(state, body.question, body.terms)
        except AskError as error:
            raise HTTPException(error.status, str(error)) from None

    return router
