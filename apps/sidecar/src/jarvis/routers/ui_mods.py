"""Local owner-only mod preview and explicit confirmation."""

from fastapi import APIRouter, HTTPException

from jarvis.brain import ui_mods
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mods", tags=["mods"])
    broker = ui_mods.ModBroker()

    def perform(action, *args, **kwargs):
        try:
            with state.lock:
                return action(state.conn, *args, **kwargs)
        except ui_mods.ModConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except ValueError:
            raise HTTPException(422, "Unsupported presentation preference or command.") from None

    @router.get("", response_model=ui_mods.View)
    def get_mods():
        return perform(broker.view)

    @router.post("/propose", response_model=ui_mods.Proposal)
    def command(body: ui_mods.CommandIn):
        return perform(broker.command, body)

    @router.post("/propose/patch", response_model=ui_mods.Proposal)
    def patch(body: ui_mods.PatchIn):
        return perform(broker.propose, body.expected_revision, patch=body.patch)

    @router.post("/confirm", response_model=ui_mods.View)
    def confirm(body: ui_mods.Confirm):
        return perform(broker.confirm, body)

    @router.post("/reject", response_model=ui_mods.View)
    def reject(body: ui_mods.Ref):
        return perform(broker.reject, body)

    @router.get("/recovery", response_model=ui_mods.RecoveryPreview)
    def recovery_preview():
        return perform(broker.recovery_preview)

    @router.post("/recovery", response_model=ui_mods.View)
    def recover(body: ui_mods.RecoverIn):
        return perform(broker.recover, body)

    return router
