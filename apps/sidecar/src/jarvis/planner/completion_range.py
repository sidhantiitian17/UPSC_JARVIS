"""Conditional owner-entered capacity scenarios, not a prediction of learning."""

from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.planner import long_range, multiday


class CompletionRangeRequest(long_range.Closed):
    plan: long_range.LongRangeRequest
    conservative_capacity_percent: int = Field(strict=True, ge=10, le=100)
    history_days: int = Field(strict=True, ge=7, le=28)


class Scenario(BaseModel):
    status: Literal["feasible", "shortfall", "unknown"]
    known_available_minutes: int
    known_shortfall_minutes: int
    unknown_learning_days: int
    overbooked_learning_days: int
    completion_day: date | None


class Observation(BaseModel):
    start_day: date
    end_day: date
    known_days: int
    unknown_days: int
    zero_days: int
    nonzero_days: int
    recorded_verified_seconds: int
    recorded_average_seconds: int | None


class CompletionRange(BaseModel):
    as_of: date
    ontology_generation: long_range.Digest
    roster_sha256: long_range.Digest
    requested_minutes: int
    deadline_day: date
    conservative_capacity_percent: int
    higher: Scenario
    conservative: Scenario
    conditional_range: tuple[date, date] | None
    observation: Observation
    preview_only: Literal[True] = True


def _scenario(draft: long_range.Draft, buffer_days: int) -> Scenario:
    learning_end = draft.deadline_day - timedelta(days=buffer_days)
    days = [day for day in draft.days if day.day < learning_end]
    unknown = sum(day.status == "unknown" for day in days)
    minutes = 0
    completion = None
    for day in days:
        if day.status == "ready":
            assert day.study_available_minutes is not None
            minutes += day.study_available_minutes
            if completion is None and minutes >= draft.total_requested_minutes:
                completion = day.day
    status = "unknown" if unknown else ("feasible" if completion is not None else "shortfall")
    return Scenario(
        status=status,
        known_available_minutes=minutes,
        known_shortfall_minutes=max(0, draft.total_requested_minutes - minutes),
        unknown_learning_days=unknown,
        overbooked_learning_days=sum(day.status == "overbooked" for day in days),
        completion_day=completion if status == "feasible" else None,
    )


def _observation(conn: sqlite3.Connection, today: date, count: int) -> Observation:
    dates = {today - timedelta(days=i) for i in range(1, count + 1)}
    _, receipts, _ = multiday._records(conn, dates, today)
    known = [v for v in receipts.values() if type(v) is int and 0 <= v <= 86_400]
    unknown = count - len(known)
    nonzero = sum(v > 0 for v in known)
    total = sum(known)
    # Zeros mean no recorded qualifying receipt, not proof of no study.
    # Sparse or incomplete samples do not yield even a descriptive average.
    average = total // len(known) if not unknown and len(known) >= 7 and nonzero >= 3 else None
    return Observation(
        start_day=min(dates),
        end_day=max(dates),
        known_days=len(known),
        unknown_days=unknown,
        zero_days=len(known) - nonzero,
        nonzero_days=nonzero,
        recorded_verified_seconds=total,
        recorded_average_seconds=average,
    )


def preview(
    conn: sqlite3.Connection, body: CompletionRangeRequest, now: datetime, *, available: bool
) -> CompletionRange:
    higher_draft = long_range.preview(conn, body.plan, now, available=available)
    percent = body.conservative_capacity_percent

    def scale(value: int | None) -> int | None:
        return value * percent // 100 if value is not None else None

    lower_plan = body.plan.model_copy(
        update={
            "weekday_capacity": [scale(v) for v in body.plan.weekday_capacity],
            "day_overrides": [
                override.model_copy(update={"capacity_minutes": scale(override.capacity_minutes)})
                for override in body.plan.day_overrides
            ],
        }
    )
    lower_draft = long_range.preview(conn, lower_plan, now, available=available)
    higher = _scenario(higher_draft, body.plan.revision_buffer_days)
    conservative = _scenario(lower_draft, body.plan.revision_buffer_days)
    return CompletionRange(
        as_of=higher_draft.today,
        ontology_generation=higher_draft.ontology_generation,
        roster_sha256=higher_draft.roster_sha256,
        requested_minutes=higher_draft.total_requested_minutes,
        deadline_day=body.plan.deadline_day,
        conservative_capacity_percent=percent,
        higher=higher,
        conservative=conservative,
        conditional_range=(higher.completion_day, conservative.completion_day)
        if higher.completion_day is not None and conservative.completion_day is not None
        else None,
        observation=_observation(conn, higher_draft.today, body.history_days),
    )
