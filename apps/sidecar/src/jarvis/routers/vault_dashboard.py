from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.state import AppState
from jarvis.vault.dashboard import snapshot
from jarvis.vault.writer import VaultError, VaultWriter


class DashboardSnapshotOut(BaseModel):
    revision: str
    filename: str
    markdown: str


class SaveDashboardIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")


class SaveDashboardOut(BaseModel):
    filename: str
    cleanup_warning: str | None = None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/vault", tags=["vault"])

    @router.get("/dashboard", response_model=DashboardSnapshotOut)
    def preview() -> DashboardSnapshotOut:
        try:
            with state.lock, transaction(state.conn):
                current = snapshot(state.conn)
        except VaultError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return DashboardSnapshotOut(
            revision=current.revision, filename=current.filename, markdown=current.markdown
        )

    @router.post(
        "/dashboard", response_model=SaveDashboardOut, response_model_exclude_none=True, status_code=201
    )
    def save(body: SaveDashboardIn) -> SaveDashboardOut:
        try:
            with state.lock, transaction(state.conn):
                current = snapshot(state.conn)
                if body.revision != current.revision:
                    raise VaultError("Study metrics or the vault folder changed. Preview again.")
                warning = VaultWriter(current.root, state.secrets.values).create_snapshot(
                    current.filename, current.markdown, current.identity
                )
        except VaultError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return SaveDashboardOut(filename=current.filename, cleanup_warning=warning)

    return router
