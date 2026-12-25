from __future__ import annotations

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from jarvis.db.migrate import transaction
from jarvis.gamification.service import progress
from jarvis.gamification.weekly import claim_weekly_badge, weekly_quests
from jarvis.state import AppState


class Event(BaseModel):
    date: str
    kind: str
    text: str


class Comeback(BaseModel):
    active: bool
    lost_streak: int
    days_done: int
    days_needed: int


class ProgressOut(BaseModel):
    xp_total: int
    xp_spent: int = 0
    legacy_xp_total: int = 0
    source_checked_xp_total: int = 0
    level: int
    xp_into_level: int
    xp_to_next_level: int
    streak: int
    best_streak: int
    freezes: int
    at_risk: bool
    today_minutes: int
    today_goal: int
    daily_goal_minutes: int
    bad_day_goal_minutes: int
    comeback: Comeback
    events: list[Event]


class WeeklyQuest(BaseModel):
    key: str
    target: int
    done: int


class WeeklyQuestsOut(BaseModel):
    week_start: str
    quests: list[WeeklyQuest]
    badge_earned: bool
    claimable: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(tags=["gamification"])

    @router.get("/gamification/progress", response_model=ProgressOut)
    def get_progress() -> dict:
        with state.lock:
            return progress(state.conn)

    @router.get("/gamification/weekly-quests", response_model=WeeklyQuestsOut)
    def get_weekly_quests(response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            return weekly_quests(state.conn)

    @router.post("/gamification/weekly-quests/claim", response_model=WeeklyQuestsOut)
    def claim_badge(response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        with state.lock, transaction(state.conn):
            result = claim_weekly_badge(state.conn)
            if result is None:
                raise HTTPException(409, "Complete the weekly quests to claim this badge.")
            return result

    return router
