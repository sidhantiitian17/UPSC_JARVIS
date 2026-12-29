"""Owner-only routes for installable mods. A mod itself never calls these: it has no token or network."""

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Response
from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator

from jarvis.mods.packages import Capability, Digest, Frame, ModError, ModStore, ModsView
from jarvis.state import AppState

ModPath = Annotated[str, Path(pattern=r"^[a-z][a-z0-9-]{1,39}$")]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class InstallIn(Body):
    source: Literal["drop", "example", "folder"]
    id: str | None = Field(default=None, max_length=80)
    path: str | None = Field(default=None, max_length=1024)


class EnableModIn(Body):
    digest: Digest
    capabilities: list[Capability] = Field(max_length=7)
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def owner_true(cls, value):
        if value is not True:
            raise ValueError("Explicit owner confirmation required.")
        return value


class SafeModeIn(Body):
    on: bool


class ModErrorIn(Body):
    digest: Digest
    message: str = Field(min_length=1, max_length=500)


class StoreIn(Body):
    key: str = Field(min_length=1, max_length=64)
    value: JsonValue


class StorageOut(BaseModel):
    values: dict[str, JsonValue]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mod-packages", tags=["mod-packages"])
    store = ModStore(state.data_dir)

    def run(action, *args):
        try:
            # Serialize package mutations with owner-confirmed local mod proposal publication.
            with state.lock:
                return action(*args)
        except ModError as error:
            raise HTTPException(error.status, str(error)) from None

    @router.get("", response_model=ModsView)
    def list_mods():
        return run(store.view)

    @router.post("/install", response_model=ModsView)
    def install_mod(body: InstallIn):
        if body.source == "folder":
            return run(store.install_folder, body.path or "")
        return run(store.install, body.source, body.id or "")

    @router.put("/safe-mode", response_model=ModsView)
    def mods_safe_mode(body: SafeModeIn):
        return run(store.set_safe_mode, body.on)

    @router.get("/{mod_id}/frame", response_model=Frame)
    def mod_frame(mod_id: ModPath, digest: Annotated[str, Query(pattern=r"^[a-f0-9]{64}$")]):
        return run(store.frame, mod_id, digest)

    @router.post("/{mod_id}/enable", response_model=ModsView)
    def enable_mod(mod_id: ModPath, body: EnableModIn):
        return run(store.enable, mod_id, body.digest, list(body.capabilities))

    @router.post("/{mod_id}/disable", response_model=ModsView)
    def disable_mod(mod_id: ModPath):
        return run(store.disable, mod_id)

    @router.post("/{mod_id}/rollback", response_model=ModsView)
    def rollback_mod(mod_id: ModPath):
        return run(store.rollback, mod_id)

    @router.delete("/{mod_id}", response_model=ModsView)
    def remove_mod(mod_id: ModPath):
        return run(store.remove, mod_id)

    @router.post("/{mod_id}/error", status_code=204, response_class=Response)
    def report_mod_error(mod_id: ModPath, body: ModErrorIn):
        run(store.record_error, mod_id, body.digest, body.message)

    @router.get("/{mod_id}/storage", response_model=StorageOut)
    def read_mod_storage(mod_id: ModPath):
        return {"values": run(store.storage, mod_id)}

    @router.put("/{mod_id}/storage", response_model=StorageOut)
    def write_mod_storage(mod_id: ModPath, body: StoreIn):
        return {"values": run(store.store, mod_id, body.key, body.value)}

    return router
