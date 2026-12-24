"""Closed local study-agent read tool. No model-selected handler, query text or mutating method."""

from datetime import date

from fastapi import APIRouter

from jarvis.brain.customization import CustomizationRequest, CustomizationWorkOrder, prepare_work_order
from jarvis.brain.study_context import DailyStudyContext, daily_context
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/study-agent", tags=["study-agent"])

    @router.get("/context", response_model=DailyStudyContext)
    def study_activity() -> DailyStudyContext:
        with state.lock:
            return daily_context(state.conn, date.today())

    @router.post("/customization/preview", response_model=CustomizationWorkOrder)
    def customization_preview(request: CustomizationRequest) -> CustomizationWorkOrder:
        return prepare_work_order(request)

    return router
