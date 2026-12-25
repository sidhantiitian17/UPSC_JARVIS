from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from jarvis.insights.service import truth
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


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/insights", tags=["insights"])

    @router.get("/truth", response_model=TruthOut)
    def get_truth() -> dict:
        with state.lock:
            return truth(state.conn)

    return router
