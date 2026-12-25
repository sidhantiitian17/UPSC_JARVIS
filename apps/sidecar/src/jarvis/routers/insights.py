from __future__ import annotations

import sqlite3
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.insights import week_plan, wording
from jarvis.insights.finish import FinishRange, finish_range
from jarvis.insights.service import truth
from jarvis.insights.week import WeekFact, week_facts
from jarvis.review.cycles import topics_due
from jarvis.state import AppState


class Day(BaseModel):
    date: str
    claimed_hours: float
    verified_hours: float


class Weekly(BaseModel):
    days: list[Day]
    claimed_hours: float
    verified_hours: float
    verified_share: int | None


class RetainedDay(BaseModel):
    date: str
    verified_minutes: int
    retained_minutes: int


class RetainedSummary(BaseModel):
    days: list[RetainedDay]
    verified_minutes: int
    retained_minutes: int
    retention_share_pct: int | None
    avg_daily_retained_minutes: int


class Calibration(BaseModel):
    tag: str
    answers: int
    accuracy: int | None
    enough_data: bool
    expected: str


class Forecast(BaseModel):
    exam_date: str
    assumed_exam_date: bool
    days_left: int
    avg_daily_verified_minutes: int
    projected_verified_hours: int


class RiskNodeSummary(BaseModel):
    node_id: str | None
    title: str
    cards: int
    due_now: int
    below_target: int
    mean_retrievability_pct: int | None


class ForgettingRiskSummary(BaseModel):
    total_cards: int
    due_now: int
    below_target: int
    target_retention_pct: int
    at_risk_nodes: list[RiskNodeSummary]


class TruthOut(BaseModel):
    weekly: Weekly
    retained: RetainedSummary
    calibration: list[Calibration]
    forecast: Forecast
    forgetting_risk: ForgettingRiskSummary
    report: list[str]


class TopicDue(BaseModel):
    node_id: str
    title: str
    subject: str | None
    next_recall: str
    due: date
    days_overdue: int


class WeekOut(BaseModel):
    first_date: date
    last_date: date
    has_data: bool
    message: str | None
    went_well: list[WeekFact]
    did_not: list[WeekFact]
    finish: FinishRange
    topics_due: list[TopicDue]
    plan: week_plan.WeekProposal
    accepted: week_plan.AcceptedWeekPlan | None


class AcceptWeekPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    daily_minutes: week_plan.DailyMinutes
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")


def current_time() -> datetime:
    return datetime.now(UTC)


def _week(conn: sqlite3.Connection, now: datetime, daily_minutes: int | None) -> dict:
    accepted = week_plan.load(conn)
    return {
        **week_facts(conn, now).model_dump(),
        "finish": finish_range(conn, now),
        "topics_due": topics_due(conn, now),
        "plan": week_plan.propose(conn, now, daily_minutes),
        "accepted": accepted if accepted and accepted.last_day >= now.astimezone().date() else None,
    }


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/insights", tags=["insights"])

    @router.get("/truth", response_model=TruthOut)
    def get_truth() -> dict:
        with state.lock:
            return truth(state.conn)

    @router.get("/week", response_model=WeekOut)
    def get_week(daily_minutes: Annotated[week_plan.DailyMinutes | None, Query()] = None) -> dict:
        """What went well, what did not, the finish range and next week's plan. No model is involved."""
        with state.lock:
            return _week(state.conn, current_time(), daily_minutes)

    @router.post("/week/plan", response_model=WeekOut)
    def accept_week_plan(body: AcceptWeekPlan) -> dict:
        now = current_time()
        with state.lock:
            try:
                with transaction(state.conn):
                    week_plan.accept(state.conn, now, body.daily_minutes, body.digest)
            except week_plan.PlanChanged as error:
                raise HTTPException(409, str(error)) from error
            return _week(state.conn, now, body.daily_minutes)

    @router.delete("/week/plan", status_code=204)
    def remove_week_plan() -> None:
        with state.lock:
            week_plan.clear(state.conn)

    @router.post("/week/wording", response_model=wording.WeekWording)
    def reword_week() -> wording.WeekWording:
        with state.lock:
            facts = week_facts(state.conn, current_time())
        return wording.reword(state, facts.went_well + facts.did_not)

    return router
