"""Owner-only routes for app upgrades. The agent's model has no token and cannot call them."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel, ConfigDict, Field

from jarvis.brain.agent.service import OnlyTrue
from jarvis.brain.upgrades.service import Config, Kind, UpgradeError, UpgradesView, of
from jarvis.mods.packages import ModError, ModId
from jarvis.state import AppState

JobId = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UpgradeRequestIn(Body):
    requirement: str = Field(min_length=5, max_length=2000)
    kind: Kind = "mod"
    mod_id: ModId | None = None


class SeenIn(Body):
    """The owner's tap, bound to the exact plan or diff that was on the screen."""

    digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: OnlyTrue


class UpgradeDiffOut(BaseModel):
    diff: str


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/upgrades", tags=["upgrades"])
    service = of(state)

    def run(action, *args, **more) -> UpgradesView:
        try:
            action(*args, **more)
        except (UpgradeError, ModError) as error:
            raise HTTPException(error.status, str(error)) from None
        return service.view()

    @router.get("", response_model=UpgradesView)
    def list_upgrades():
        return service.view()

    @router.put("/config", response_model=UpgradesView)
    def configure_upgrades(body: Config):
        return run(service.configure, body)

    @router.post("", response_model=UpgradesView)
    def request_upgrade(body: UpgradeRequestIn):
        return run(service.draft, body.kind, body.requirement, body.mod_id)

    @router.get("/{job_id}/diff", response_model=UpgradeDiffOut)
    def upgrade_diff(job_id: JobId):
        try:
            return {"diff": service.diff(job_id)}
        except UpgradeError as error:
            raise HTTPException(error.status, str(error)) from None

    @router.post("/{job_id}/start", response_model=UpgradesView)
    def start_upgrade(job_id: JobId, body: SeenIn):
        return run(service.start, job_id, body.digest)

    @router.post("/{job_id}/cancel", response_model=UpgradesView)
    def cancel_upgrade(job_id: JobId):
        return run(service.cancel, job_id)

    @router.post("/{job_id}/checks", response_model=UpgradesView)
    def check_upgrade(job_id: JobId, body: SeenIn):
        return run(service.run_checks, job_id, body.digest)

    @router.post("/{job_id}/apply", response_model=UpgradesView)
    def apply_upgrade(job_id: JobId, body: SeenIn):
        return run(service.apply, job_id, body.digest)

    @router.post("/{job_id}/rollback", response_model=UpgradesView)
    def roll_back_upgrade(job_id: JobId, body: SeenIn):
        return run(service.roll_back, job_id, body.digest)

    @router.delete("/{job_id}", response_model=UpgradesView)
    def forget_upgrade(job_id: JobId, keep_applied: bool = False):
        return run(service.forget, job_id, keep_applied=keep_applied)

    return router
