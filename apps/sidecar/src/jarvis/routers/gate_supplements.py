"""Optional ordinary review inside the gate UI, never a scored gate response."""

import sqlite3

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from jarvis.gate import supplements
from jarvis.review import fsrs_service as review
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.routers.review import RateOut, ReviewAnswerOut
from jarvis.routers.review_access import review_access
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import authority_write, checked_roster


class Card(BaseModel):
    card_id: int
    question_id: int
    revision: str
    selection_digest: str
    stem: str
    options: list[str]
    due: str
    page: int
    answered_index: int | None = None
    tier: int = 1


class Inventory(BaseModel):
    scored_count: int
    requested: int
    cards: list[Card]


class Selected(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    card_id: int = Field(ge=1, le=2**63 - 1)
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    selection_digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class Answer(Selected):
    chosen_index: int = Field(ge=0, le=3)
    resume: bool = False


class Rate(Selected):
    rating: int = Field(ge=1, le=4)
    answer_receipt: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/sessions/{session_id}/gate/supplements", tags=["gate"])
    headers = {"Cache-Control": "no-store"}

    def run(session_id: int, body=None, *, rating=False):
        retire = False
        try:
            with review_access(state):
                try:
                    with authority_write(state.conn):
                        roster = checked_roster(state.conn, available=state.ontology_available)
                        retire = state.ontology_available and roster is None
                        if body is None:
                            return supplements.candidates(state.conn, session_id, roster)
                        supplements.require_candidate(
                            state.conn, session_id, roster, body.card_id, body.revision, body.selection_digest
                        )
                        if rating:
                            if not body.confirmed:
                                raise ValueError
                            return review.rate_answered_card(
                                state.conn,
                                body.card_id,
                                body.revision,
                                body.rating,
                                body.answer_receipt,
                                roster=roster,
                            )
                        return review.submit_review_answer(
                            state.conn,
                            body.card_id,
                            body.revision,
                            body.chosen_index,
                            resume=body.resume,
                            roster=roster,
                        )
                finally:
                    if retire:
                        state.invalidate_ontology()
        except HTTPException as exc:
            raise HTTPException(exc.status_code, exc.detail, headers=headers) from None
        except (KeyError, review.StaleReview):
            raise HTTPException(
                409, "Due supplemental card or exact source changed; reload.", headers=headers
            ) from None
        except ValueError:
            raise HTTPException(
                422, "Invalid supplemental review or confirmation.", headers=headers
            ) from None
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(503, "Local review authority unavailable; reopen.", headers=headers) from None

    def session_number(value: str) -> int:
        if (
            not value.isascii()
            or not value.isdecimal()
            or len(value) > 19
            or not 1 <= int(value) <= 2**63 - 1
        ):
            raise HTTPException(422, "Invalid session.", headers=headers)
        return int(value)

    @router.get("", response_model=Inventory)
    def inventory(session_id: str, response: Response):
        response.headers.update(headers)
        return run(session_number(session_id))

    @router.post("/answer", response_model=ReviewAnswerOut, openapi_extra=_closed_request_schema(Answer))
    async def answer(session_id: str, request: Request, response: Response):
        response.headers.update(headers)
        body = await _streamed_body(
            request, Answer, max_bytes=1024, error="Invalid bounded supplemental answer."
        )
        number = session_number(session_id)
        return await run_in_threadpool(lambda: run(number, body))

    @router.post("/rate", response_model=RateOut, openapi_extra=_closed_request_schema(Rate))
    async def rate(session_id: str, request: Request, response: Response):
        response.headers.update(headers)
        body = await _streamed_body(
            request, Rate, max_bytes=1024, error="Invalid bounded supplemental rating."
        )
        number = session_number(session_id)
        return await run_in_threadpool(lambda: run(number, body, rating=True))

    return router
