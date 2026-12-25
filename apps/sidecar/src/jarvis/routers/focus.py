from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.focus.service import (
    add_samples,
    app_rules,
    day_hours,
    doomscroll_enabled,
    focus_guard_enabled,
    local_date,
    planned_window,
    summary,
    validate_samples,
)
from jarvis.state import AppState


class Sample(BaseModel):
    model_config = ConfigDict(extra="forbid")  # a window title can never be sent, so it can never be stored

    ts: str | None = None
    category: Literal["study", "neutral", "distraction"]
    app: str = Field(min_length=1, max_length=80)
    # Where the sample was taken: inside a focus block, or inside today's planned
    # study window (doomscroll detector). The sidecar validates both opt-ins and,
    # for "planned", that the timestamp really falls in the planned window.
    context: Literal["session", "planned"] = "session"

    @field_validator("ts")
    @classmethod
    def readable(cls, value: str | None) -> str | None:
        if value and local_date(value) is None:
            raise ValueError("ts must be an ISO 8601 time")
        return value


class SamplesIn(BaseModel):
    samples: list[Sample] = Field(max_length=200)


class StoredOut(BaseModel):
    stored: int


class FocusHourSeconds(BaseModel):
    study: int
    neutral: int
    distraction: int


class FocusDayView(BaseModel):
    enabled: bool
    hours: list[FocusHourSeconds]


class DayOut(BaseModel):
    date: str
    study_minutes: float
    neutral_minutes: float
    distraction_minutes: float
    session_distraction_minutes: float
    planned_distraction_minutes: float


class TotalsOut(BaseModel):
    study_minutes: float
    neutral_minutes: float
    distraction_minutes: float
    session_distraction_minutes: float
    planned_distraction_minutes: float


class AppMinutes(BaseModel):
    app: str
    minutes: float


class FocusSummaryOut(BaseModel):
    enabled: bool
    doomscroll_enabled: bool
    days: list[DayOut]
    totals: TotalsOut
    top_distraction_apps: list[AppMinutes]


class AppRuleOut(BaseModel):
    app: str
    category: Literal["study", "neutral", "distraction"]


class PlannedWindowOut(BaseModel):
    start: str
    end: str


class DoomscrollOut(BaseModel):
    """What the desktop watcher needs: the second opt-in, the owner's app rules,
    and today's planned window (only while the detector is on)."""

    enabled: bool
    app_rules: list[AppRuleOut]
    planned_window: PlannedWindowOut | None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/focus", tags=["focus"])

    @router.post("/samples", response_model=StoredOut)
    def post_samples(body: SamplesIn) -> dict:
        with state.lock:
            samples = [s.model_dump() for s in body.samples]
            refusal = validate_samples(state.conn, samples)
            if refusal:
                raise HTTPException(status_code=409, detail=refusal)
            return {"stored": add_samples(state.conn, samples)}

    @router.get("/day", response_model=FocusDayView)
    def get_day(day: date) -> dict:
        with state.lock:
            active = focus_guard_enabled(state.conn)
            return {"enabled": active, "hours": day_hours(state.conn, day) if active else []}

    @router.get("/summary", response_model=FocusSummaryOut)
    def get_summary(days: int = Query(7, ge=1, le=31)) -> dict:
        with state.lock:
            return {
                "enabled": focus_guard_enabled(state.conn),
                "doomscroll_enabled": doomscroll_enabled(state.conn),
                **summary(state.conn, days),
            }

    @router.get("/doomscroll", response_model=DoomscrollOut)
    def get_doomscroll() -> dict:
        with state.lock:
            enabled = doomscroll_enabled(state.conn)
            window = planned_window(state.conn, datetime.now(UTC).astimezone().date()) if enabled else None
            return {
                "enabled": enabled,
                "app_rules": app_rules(state.conn),
                "planned_window": (
                    {"start": window[0].isoformat(), "end": window[1].isoformat()} if window else None
                ),
            }

    return router
