"""Day 1 and now, per topic (specs/day-thirty.feature)."""

from fastapi import APIRouter

from jarvis.insights.day_thirty import ThenAndNow, then_and_now
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/competence", tags=["insights"])

    @router.get("/then-and-now", response_model=ThenAndNow)
    def get_then_and_now():
        with state.lock:
            return then_and_now(state.conn)

    return router
