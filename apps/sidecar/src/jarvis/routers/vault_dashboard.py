from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.state import AppState
from jarvis.vault import library_notes, mirror
from jarvis.vault.dashboard import snapshot
from jarvis.vault.dashboard import (
    DASHBOARD_FILENAME,
    DATA_FILENAME,
    live_dashboard,
    snapshot,
    write_live_dashboard,
)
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


class VaultNotesOut(BaseModel):
    written: int
    unchanged: int
    left: int
    reasons: list[str]


class DueDatesOut(BaseModel):
    updated: int
    left: int
class LiveDashboardOut(BaseModel):
    revision: str
    dashboard_filename: str
    dashboard_markdown: str
    data_filename: str
    data_markdown: str


class SaveLiveDashboardOut(BaseModel):
    dashboard_filename: str
    data_filename: str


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

    def writer() -> VaultWriter | None:
        row = state.conn.execute("select value_json from setting where key='vault_path'").fetchone()
        path = json.loads(row["value_json"]) if row else None
        return VaultWriter(path, secrets=state.secrets.values) if path else None

    @router.post("/notes", response_model=VaultNotesOut)
    def update_notes() -> VaultNotesOut:
        with state.lock:
            vault = writer()
            if vault is None:
                raise HTTPException(409, "Choose a vault folder in Settings first.")
            if not vault.root.is_dir():
                raise HTTPException(409, "The vault folder does not exist.")
            notes = library_notes.plan_all(state.conn, vault)
        report = library_notes.write(vault, notes)  # some hundred files, so not while holding the lock
        return VaultNotesOut(**vars(report))

    @router.post("/due-dates", response_model=DueDatesOut)
    def refresh_due_dates() -> DueDatesOut:
        """Without a vault, or with one that is gone, there is nothing to refresh."""
        with state.lock:
            vault = writer()
            if vault is None:
                return DueDatesOut(updated=0, left=0)
            updated, left = mirror.refresh_due_dates(state.conn, vault)
        return DueDatesOut(updated=updated, left=left)
    @router.get("/dashboard/live", response_model=LiveDashboardOut)
    def preview_live() -> LiveDashboardOut:
        try:
            with state.lock, transaction(state.conn):
                current = live_dashboard(state.conn)
        except VaultError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return LiveDashboardOut(
            revision=current.revision,
            dashboard_filename=DASHBOARD_FILENAME,
            dashboard_markdown=current.dashboard_markdown,
            data_filename=DATA_FILENAME,
            data_markdown=current.data_markdown,
        )

    @router.post("/dashboard/live", response_model=SaveLiveDashboardOut)
    def save_live(body: SaveDashboardIn) -> SaveLiveDashboardOut:
        try:
            with state.lock, transaction(state.conn):
                current = live_dashboard(state.conn)
                if body.revision != current.revision:
                    raise VaultError("Study metrics or the vault folder changed. Preview again.")
                write_live_dashboard(VaultWriter(current.root, state.secrets.values), current)
        except VaultError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return SaveLiveDashboardOut(
            dashboard_filename=DASHBOARD_FILENAME, data_filename=DATA_FILENAME
        )

    return router
