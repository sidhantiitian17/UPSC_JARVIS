from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from jarvis.brain.decisions import DecisionClient, DecisionInput, StudyDecision
from jarvis.db.migrate import transaction
from jarvis.pyq.review_binding import ReviewBindingError
from jarvis.review import calibration, fsrs_service, full_personal, personal, phone_export
from jarvis.review.cycles import snapshot as cycle_snapshot
from jarvis.review.fsrs_service import (
    StaleReview,
    public_queue,
    rate_answered_card,
    reveal_preview,
    shutdown_queue,
    stats,
    submit_review_answer,
)
from jarvis.review.next_focus import weekly_next_focus
from jarvis.review.objective import summary as objective_summary
from jarvis.review.risk import risk_snapshot
from jarvis.review.weekly import weekly_summary
from jarvis.review.weekly_test import (
    WeeklyTestConflict,
    get_or_create_weekly_test,
    save_weekly_test_draft,
    submit_weekly_test,
)
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.routers.review_access import review_access
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import CheckedRoster, authority_write, checked_roster


class ReviewPyqSource(BaseModel):
    question_id: str
    revision: str
    year: int
    paper: str
    number: int
    page: int
    source_url: str
    source_sha256: str


class ReviewCard(BaseModel):
    card_id: int
    question_id: int
    subject: str
    due: str
    revision: str
    stem: str
    options: list[str]
    answered_index: int | None = None
    pyq_source: ReviewPyqSource | None = None


class ReviewStats(BaseModel):
    due_now: int
    daily_limit: int
    reviewed_today: int
    remaining_today: int
    total_cards: int


class WeeklyReviewDay(BaseModel):
    date: str
    logged_updates: int
    non_again_ratings: int
    again_or_lapse: int


class DueSource(BaseModel):
    source: Literal["generated", "fallback", "pyq"]
    due: int


class WeeklyReviewQueue(BaseModel):
    due_now: int
    overdue: int
    remaining_today: int
    by_source: list[DueSource]


class WeeklyReviewOut(BaseModel):
    as_of: str
    days: list[WeeklyReviewDay]
    logged_updates: int
    distinct_cards: int
    non_again_ratings: int
    again_or_lapse: int
    queue: WeeklyReviewQueue


class WeeklyTestPools(BaseModel):
    due: int
    verified: int


class WeeklyTestResult(BaseModel):
    correct: int
    total: int
    answered: int
    skipped: int
    excluded: int


class WeeklyTestItemOut(BaseModel):
    position: int
    question_id: int
    pool: Literal["due", "verified"]
    source: Literal["pyq", "generated", "fallback"]
    subject: str
    stem: str
    options: list[str]
    chosen_index: int | None = None
    correct: bool | None = None
    answer_index: int | None = None
    excluded: bool = False
    explanation: str | None = None
    source_quote: str | None = None


class WeeklyTestDraftAnswer(BaseModel):
    question_id: int
    chosen_index: int


class WeeklyTestOut(BaseModel):
    id: int
    iso_year: int
    iso_week: int
    week_key: str
    week_start: str
    target: int
    total: int
    shortfall: int
    complete: bool
    message: str
    pools: WeeklyTestPools
    status: Literal["open", "submitted"]
    created_at: str
    submitted_at: str | None = None
    result: WeeklyTestResult | None = None
    draft_answers: list[WeeklyTestDraftAnswer]
    items: list[WeeklyTestItemOut]


class WeeklyTestAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    question_id: int = Field(gt=0)
    chosen_index: int = Field(ge=0, le=20)


class WeeklyTestSubmitIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    answers: list[WeeklyTestAnswerIn] = Field(max_length=30)


class RiskGroup(BaseModel):
    node_id: str | None
    title: str
    node_reviewed: bool | None
    cards: int
    modeled: int
    unknown: int
    due_now: int
    below_target: int
    mean_retrievability: float | None


class RiskOut(BaseModel):
    as_of: str
    target_retention: float
    total_cards: int
    nodes_without_cards: int
    groups: list[RiskGroup]


class DelayedRetrievalCohort(BaseModel):
    min_delay_days: int
    total: int
    correct: int


class DelayedRetrievalOut(BaseModel):
    observed_first_responses: int
    unmeasured_interval: int
    cohorts: list[DelayedRetrievalCohort]
    interpretation: str


class RecallCycleCard(BaseModel):
    card_id: int
    pyq_id: str
    stage: int | None


class RecallCycleGroup(BaseModel):
    node_id: str
    title: str
    eligible_cards: int
    unknown_cards: int
    anchored_cards: int
    stage_counts: list[int]
    cards: list[RecallCycleCard]


class RecallCycleOut(BaseModel):
    as_of: str
    stage_days: list[int]
    unassigned_cards: int
    groups: list[RecallCycleGroup]
    interpretation: str


class NextFocusGroup(BaseModel):
    node_id: str
    title: str
    observed_cards: int
    incorrect_cards: int
    due_incorrect_cards: int
    eligible_incorrect_cards: int


class NextFocusOut(BaseModel):
    as_of: str
    first_date: str
    last_date: str
    roster_available: bool
    active_pyq_cards: int
    observed_cards: int
    unknown_cards: int
    stale_cards: int
    unassigned_cards: int
    remaining_today: int
    omitted_groups: int
    groups: list[NextFocusGroup]


class ReviewAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    chosen_index: int = Field(ge=0, le=3)
    resume: bool = False
    first_response_only: bool = False
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class ReviewPreviewOut(BaseModel):
    answer_index: int
    explanation: str
    source_quote: str


class ReviewAnswerOut(ReviewPreviewOut):
    answer_receipt: str
    chosen_index: int
    correct: bool


class RateIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    rating: int = Field(ge=1, le=4)
    first_response_only: bool = False
    answer_receipt: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class RateOut(BaseModel):
    card_id: int
    due: str
    interval_days: float


@contextmanager
def _cycle_authority(state: AppState, *, write: bool) -> Iterator[CheckedRoster | None]:
    """One checked roster in the same snapshot as the optional cycle operation."""
    with review_access(state):
        retire = False
        try:
            if write:
                # Keep commit failure inside rollback boundary.
                with authority_write(state.conn):
                    roster = _checked_cycle_roster(state)
                    retire = state.ontology_available and roster is None
                    yield roster
            else:
                state.conn.execute("begin")
                try:
                    roster = _checked_cycle_roster(state)
                    retire = state.ontology_available and roster is None
                    yield roster
                finally:
                    state.conn.execute("rollback")
        finally:
            # Retire only after finishing the review transaction/read snapshot. A
            # missing cycle authority is not a reason to reject ordinary review.
            if retire:
                state.invalidate_ontology()


def _checked_cycle_roster(state: AppState) -> CheckedRoster | None:
    try:
        return checked_roster(state.conn, available=state.ontology_available)
    except sqlite3.Error:
        return None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/review", tags=["review"])

    @contextmanager
    def export_snapshot():
        with review_access(state):
            state.conn.execute("begin")
            try:
                yield state.conn
            finally:
                state.conn.execute("rollback")

    @router.get("/phone-export/eligible", response_model=phone_export.Inventory)
    def phone_export_inventory(response: Response) -> phone_export.Inventory:
        response.headers["Cache-Control"] = "no-store"
        try:
            with export_snapshot() as conn:
                return phone_export.inventory(conn)
        except (ValueError, TypeError):
            raise HTTPException(503, "Local export selection unavailable.") from None

    def run_phone_preview(body: phone_export.Selection) -> phone_export.Preview:
        try:
            with export_snapshot() as conn:
                return phone_export.preview(conn, body)[0]
        except phone_export.Conflict as exc:
            raise HTTPException(409, str(exc)) from None
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid or oversized private export selection.") from None

    @router.post(
        "/phone-export/preview",
        response_model=phone_export.Preview,
        openapi_extra=_closed_request_schema(phone_export.Selection),
    )
    async def phone_export_preview(request: Request, response: Response) -> phone_export.Preview:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            phone_export.Selection,
            max_bytes=32 * 1024,
            error="Invalid or oversized private export selection.",
        )
        return await run_in_threadpool(run_phone_preview, body)

    def run_phone_materialize(body: phone_export.Materialize) -> phone_export.Receipt:
        try:
            with export_snapshot() as conn:
                return phone_export.materialize(conn, body)
        except phone_export.Conflict as exc:
            raise HTTPException(409, str(exc)) from None
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid or oversized private export selection.") from None

    @router.post(
        "/phone-export/materialize",
        response_model=phone_export.Receipt,
        openapi_extra=_closed_request_schema(phone_export.Materialize),
    )
    async def phone_export_materialize(request: Request, response: Response) -> phone_export.Receipt:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            phone_export.Materialize,
            max_bytes=32 * 1024,
            error="Invalid or oversized private export selection.",
        )
        return await run_in_threadpool(run_phone_materialize, body)

    @router.get("/queue", response_model=list[ReviewCard])
    def get_queue() -> list[dict]:
        with review_access(state):
            return public_queue(state.conn)

    @router.get("/shutdown", response_model=list[ReviewCard])
    def get_shutdown_queue(response: Response) -> list[dict]:
        response.headers["Cache-Control"] = "no-store"
        with review_access(state):
            return shutdown_queue(state.conn)

    @router.get("/stats", response_model=ReviewStats)
    def get_stats() -> dict:
        with review_access(state):
            return stats(state.conn)

    @router.get("/risk", response_model=RiskOut)
    def get_risk() -> dict:
        with review_access(state):
            return risk_snapshot(state.conn)

    @router.get("/weekly", response_model=WeeklyReviewOut)
    def get_weekly_review() -> dict:
        with review_access(state):
            return weekly_summary(state.conn)

    @router.get("/weekly-test", response_model=WeeklyTestOut)
    def get_weekly_test(response: Response) -> dict:
        # Lazy creation: opening this week's test snapshots it for the ISO week.
        response.headers["Cache-Control"] = "no-store"
        with review_access(state), authority_write(state.conn):
            return get_or_create_weekly_test(state.conn)

    @router.put("/weekly-test/draft", response_model=WeeklyTestOut)
    def save_weekly_test_draft_route(body: WeeklyTestSubmitIn, response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        answers = {answer.question_id: answer.chosen_index for answer in body.answers}
        if len(answers) != len(body.answers):
            raise HTTPException(422, "Answer each question at most once.")
        try:
            with review_access(state), authority_write(state.conn):
                return save_weekly_test_draft(state.conn, answers)
        except WeeklyTestConflict as e:
            raise HTTPException(409, str(e)) from e
        except ValueError as e:
            raise HTTPException(422, str(e)) from e

    @router.post("/weekly-test/submit", response_model=WeeklyTestOut)
    def submit_weekly_test_route(body: WeeklyTestSubmitIn, response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        answers = {answer.question_id: answer.chosen_index for answer in body.answers}
        if len(answers) != len(body.answers):
            raise HTTPException(422, "Answer each question at most once.")
        try:
            with review_access(state), authority_write(state.conn):
                return submit_weekly_test(state.conn, answers)
        except WeeklyTestConflict as e:
            raise HTTPException(409, str(e)) from e
        except ValueError as e:
            raise HTTPException(422, str(e)) from e

    @router.get("/delayed-retrieval", response_model=DelayedRetrievalOut)
    def delayed_retrieval() -> dict:
        with review_access(state):
            return objective_summary(state.conn)

    @router.post("/decisions")
    def decisions(body: DecisionInput, response: Response) -> dict[str, StudyDecision]:
        response.headers["Cache-Control"] = "no-store"
        return DecisionClient().decide(body)

    @router.get("/personal")
    def schedule(response: Response) -> personal.PersonalSchedule:
        response.headers["Cache-Control"] = "no-store"
        with review_access(state):
            return personal.current(state.conn)

    @router.post("/personal")
    def set_schedule(body: personal.PersonalAction) -> personal.PersonalSchedule:
        with review_access(state), transaction(state.conn):
            return personal.change(state.conn, body, fsrs_service._utc(None))

    @router.get("/personal/full", response_model=full_personal.FullView)
    def full_schedule(response: Response) -> full_personal.FullView:
        response.headers["Cache-Control"] = "no-store"
        with review_access(state):
            return personal.full_status(state.conn)

    @router.post("/personal/full", response_model=full_personal.FullView)
    def set_full_schedule(body: full_personal.FullAction, response: Response) -> full_personal.FullView:
        response.headers["Cache-Control"] = "no-store"
        with review_access(state), transaction(state.conn):
            try:
                return personal.change_full(
                    state.conn, body, fsrs_service._utc(None),
                    f"{id(state)}:{id(state.conn)}:{state.interview_privacy_revision}",
                )
            except ValueError as error:
                raise HTTPException(409, str(error)) from None

    @router.get("/calibration", response_model=calibration.CalibrationOut)
    def calibration_report(response: Response) -> calibration.CalibrationOut:
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(503, "Local calibration evidence unavailable; reopen the database.")
            try:
                state.conn.execute("begin")
                try:
                    return calibration.snapshot(state.conn, fsrs_service._utc(None))
                finally:
                    state.conn.execute("rollback")
            except sqlite3.Error:
                raise HTTPException(503, "Local calibration evidence unavailable.") from None

    @router.get("/next-focus", response_model=NextFocusOut)
    def next_focus() -> dict:
        with _cycle_authority(state, write=False) as roster:
            return weekly_next_focus(state.conn, fsrs_service._utc(None), roster=roster)

    @router.get("/recall-cycles", response_model=RecallCycleOut)
    def recall_cycles() -> dict:
        with _cycle_authority(state, write=False) as roster:
            return cycle_snapshot(state.conn, fsrs_service._utc(None), roster=roster)

    @router.post("/cards/{card_id}/answer", response_model=ReviewAnswerOut)
    def answer(card_id: int, body: ReviewAnswerIn) -> dict:
        try:
            with _cycle_authority(state, write=True) as roster:
                return submit_review_answer(
                    state.conn, card_id, body.revision, body.chosen_index,
                    resume=body.resume, first_response_only=body.first_response_only, roster=roster,
                )
        except KeyError as e:
            raise HTTPException(404, "Card not found.") from e
        except (ReviewBindingError, StaleReview) as e:
            raise HTTPException(409, str(e)) from e
        except ValueError as e:
            raise HTTPException(422, str(e)) from e

    @router.get("/cards/{card_id}/preview", response_model=ReviewPreviewOut)
    def preview(card_id: int, revision: str) -> dict:
        try:
            with review_access(state), authority_write(state.conn):
                return reveal_preview(state.conn, card_id, revision)
        except KeyError as e:
            raise HTTPException(404, "Card not found.") from e
        except (ReviewBindingError, StaleReview) as e:
            raise HTTPException(409, str(e)) from e
        except ValueError as e:
            raise HTTPException(422, str(e)) from e

    @router.post("/cards/{card_id}/rate", response_model=RateOut)
    def rate(card_id: int, body: RateIn) -> dict:
        try:
            with _cycle_authority(state, write=True) as roster:
                return rate_answered_card(
                    state.conn, card_id, body.revision, body.rating, body.answer_receipt,
                    first_response_only=body.first_response_only, roster=roster,
                )
        except KeyError as e:
            raise HTTPException(status_code=404, detail="card not found") from e
        except (ReviewBindingError, StaleReview) as e:
            raise HTTPException(status_code=409, detail=str(e)) from e
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    return router
