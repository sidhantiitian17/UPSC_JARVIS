"""How good a study session was, from recorded facts only (specs/study-log.feature)."""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

POINTS_PER_PAUSE = 5
MAX_PAUSE_POINTS = 20
MIN_SECONDS = 60
MAX_COUNT = 1000
FORMULA = (
    "100 × focused time ÷ time from start to end bookmark, "
    f"minus {POINTS_PER_PAUSE} for each pause (at most {MAX_PAUSE_POINTS} off), never below 0"
)


class PauseLog(BaseModel):
    """What the focus timer saw. Too large values are cut later, so they never strand a session."""

    user_count: int = Field(ge=0)
    user_seconds: int = Field(ge=0)
    idle_count: int = Field(ge=0)
    idle_seconds: int = Field(ge=0)


class Quality(BaseModel):
    status: Literal["scored", "too_short", "not_recorded"]
    score: int | None = None
    elapsed_seconds: int | None = None
    focused_seconds: int | None = None
    pauses: PauseLog | None = None
    pause_points: int | None = None
    untimed_seconds: int | None = None
    """Time between the bookmarks when the focus timer was neither running nor paused."""
    formula: str = FORMULA


NOT_RECORDED = Quality(status="not_recorded")


def elapsed_seconds(started_at: str, ended_at: str) -> int:
    span = datetime.fromisoformat(ended_at) - datetime.fromisoformat(started_at)
    return max(0, int(span.total_seconds()))


def save_pauses(
    conn: sqlite3.Connection, session_id: int, pauses: PauseLog, focused: int, elapsed: int
) -> None:
    free = max(0, elapsed - focused)
    user = min(pauses.user_seconds, free)
    conn.execute(
        "insert into session_pause(session_id,user_count,user_seconds,idle_count,idle_seconds) "
        "values (?,?,?,?,?)",
        (
            session_id,
            min(pauses.user_count, MAX_COUNT),
            user,
            min(pauses.idle_count, MAX_COUNT),
            min(pauses.idle_seconds, free - user),
        ),
    )


def quality_of(session: Mapping | sqlite3.Row, pauses: Mapping | sqlite3.Row | None) -> Quality:
    if pauses is None or not session["ended_at"]:
        return NOT_RECORDED
    log = PauseLog(**{key: pauses[key] for key in PauseLog.model_fields})
    elapsed = elapsed_seconds(session["started_at"], session["ended_at"])
    focused = min(session["focused_seconds"], elapsed)
    points = min(MAX_PAUSE_POINTS, POINTS_PER_PAUSE * (log.user_count + log.idle_count))
    scored = elapsed >= MIN_SECONDS
    return Quality(
        status="scored" if scored else "too_short",
        score=max(0, round(100 * focused / elapsed) - points) if scored else None,
        elapsed_seconds=elapsed,
        focused_seconds=focused,
        pauses=log,
        pause_points=points,
        untimed_seconds=max(0, elapsed - focused - log.user_seconds - log.idle_seconds),
    )


def session_quality(conn: sqlite3.Connection, session: Mapping | sqlite3.Row) -> Quality:
    row = conn.execute("select * from session_pause where session_id=?", (session["id"],)).fetchone()
    return quality_of(session, row)
