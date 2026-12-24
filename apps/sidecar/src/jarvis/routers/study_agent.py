"""Closed study-agent read, inert preview and local owner intent confirmation routes."""

from datetime import date

from fastapi import APIRouter, HTTPException

from jarvis.brain import action_broker, proactive_provider
from jarvis.brain.agent.engine import daily_brief_ready
from jarvis.brain.customization import CustomizationRequest, CustomizationWorkOrder, prepare_work_order
from jarvis.brain.study_context import DailyStudyContext, daily_context
from jarvis.planner import intention
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/study-agent", tags=["study-agent"])

    @router.get("/context", response_model=DailyStudyContext)
    def study_activity() -> DailyStudyContext:
        with state.lock:
            if not state.planner_snapshot_available():
                raise HTTPException(503, "Local study context unavailable; reopen the local engine.")
            return daily_context(state.conn, date.today())

    @router.post("/customization/preview", response_model=CustomizationWorkOrder)
    def customization_preview(request: CustomizationRequest) -> CustomizationWorkOrder:
        return prepare_work_order(request)

    @router.get("/actions/pending", response_model=action_broker.PendingIntention | None)
    def pending_action() -> action_broker.PendingIntention | None:
        with state.lock:
            return state.intention_actions.pending()

    @router.post("/actions/propose/intention", response_model=action_broker.PendingIntention)
    def propose_intention(body: action_broker.ProposeIntention) -> action_broker.PendingIntention:
        try:
            with state.lock:
                return state.intention_actions.propose(state.conn, body)
        except (action_broker.ActionConflict, intention.IntentionConflict) as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/actions/cancel")
    def cancel_action(body: action_broker.ActionRef) -> dict[str, bool]:
        try:
            with state.lock:
                state.intention_actions.cancel(body)
            return {"cancelled": True}
        except action_broker.ActionConflict as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/actions/confirm", response_model=intention.IntentionSnapshot)
    def confirm_action(body: action_broker.ConfirmAction) -> intention.IntentionSnapshot:
        try:
            with state.lock:
                return state.intention_actions.confirm(state.conn, body)
        except (action_broker.ActionConflict, intention.IntentionConflict) as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.get("/proactive/consent", response_model=proactive_provider.ConsentView)
    def proactive_consent() -> proactive_provider.ConsentView:
        try:
            with state.lock:
                return proactive_provider.consent_view(
                    proactive_provider.load(state.conn), freellmapi_ready=daily_brief_ready(state)
                )
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.put("/proactive/consent", response_model=proactive_provider.ConsentView)
    def set_proactive_consent(body: proactive_provider.Consent) -> proactive_provider.ConsentView:
        try:
            with state.lock:
                return proactive_provider.consent_view(
                    proactive_provider.configure(state.conn, body), freellmapi_ready=daily_brief_ready(state)
                )
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    return router
