from __future__ import annotations

import hmac
import json
import os
import re
import sqlite3
import struct
from pathlib import Path
from typing import Literal
from zipfile import BadZipFile
from zlib import error as DeflateError

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.privacy.service import CATEGORY_IDS, delete_category, summary
from jarvis.state import AppState
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup


class CategoryOut(BaseModel):
    id: str
    title: str
    description: str
    warning: str
    count: int
    where: str
    retention: str


class LocationsOut(BaseModel):
    data_dir: str | None
    vault_path: str | None
    library_path: str | None


class PrivacyOut(BaseModel):
    categories: list[CategoryOut]
    locations: LocationsOut
    notes: list[str]


class BackupExportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    output: str = Field(min_length=1, max_length=4096)


class BackupExportOut(BaseModel):
    saved: Literal[True]


class BackupInspectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    archive: str = Field(min_length=1, max_length=4096)


class BackupPreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format_version: int = Field(ge=1)
    schema_version: int = Field(ge=1)
    bytes: int = Field(gt=0)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    archive_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class BackupRestoreIn(BackupInspectIn):
    output: str = Field(min_length=1, max_length=4096)
    preview: BackupPreview
    upgrade_schema_21_to_27: bool = Field(default=False, strict=True)
    upgrade_schema_22_to_27: bool = Field(default=False, strict=True)
    upgrade_schema_23_to_27: bool = Field(default=False, strict=True)
    upgrade_schema_24_to_27: bool = Field(default=False, strict=True)
    upgrade_schema_25_to_27: bool = Field(default=False, strict=True)
    upgrade_schema_26_to_27: bool = Field(default=False, strict=True)


class BackupRestoreOut(BaseModel):
    restored: Literal[True]


def _destination(value: str, suffix: str = ".zip") -> Path:
    # A native chooser supplies this path; defend the filesystem boundary again.
    message = f"Choose an ordinary absolute local {suffix} path."
    if any(ord(char) < 32 for char in value) or value.startswith(("//", "\\")):
        raise HTTPException(422, message)
    parts = re.split(r"[/\\]", value)
    if any(part in (".", "..") for part in parts):
        raise HTTPException(422, message)
    if os.name == "nt":
        ordinary_drive = re.match(r"^[A-Za-z]:[/\\]", value)
        reserved = r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)"
        if (
            ordinary_drive is None
            or re.search(r'[<>:"|?*]', value[2:])
            or any(re.match(reserved, part, re.IGNORECASE) or part.endswith((".", " ")) for part in parts[1:])
        ):
            raise HTTPException(422, message)
    elif "\\" in value:
        raise HTTPException(422, message)
    destination = Path(value)
    if not destination.is_absolute() or destination.suffix.lower() != suffix:
        raise HTTPException(422, message)
    return destination


def delete_private_category(state: AppState, category: str) -> None:
    """Caller holds the lock and has the owner's explicit confirmation."""
    # Retire any in-flight interview reply on explicit privacy deletion.
    state.interview_privacy_revision += 1
    if category in {"mains_questions", "mains_practice", "library", "current_affairs"}:
        # Confirmed privacy deletion retires in-memory pending CA prompt authority,
        # including on an uncertain failed DB deletion. No old save can repopulate it.
        state.ca_prompt_broker.clear()
    delete_category(state.conn, category)
    if category == "mains_practice" and state.paper_clock is not None:
        state.paper_clock.invalidate()


def build_router(state: AppState, *, backup_token: str | None = None) -> APIRouter:
    router = APIRouter(prefix="/privacy", tags=["privacy"])

    def current() -> dict:
        def setting(key: str):  # noqa: ANN202
            row = state.conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
            return json.loads(row["value_json"]) if row else None

        data_dir = str(state.data_dir) if state.data_dir else None
        return summary(state.conn, data_dir, setting("vault_path"), setting("library_path"))

    @router.get("/summary", response_model=PrivacyOut)
    def get_summary() -> dict:
        with state.lock:
            return current()

    def require_backup_capability(x_jarvis_backup_token: str | None = Header(default=None)) -> None:
        if (
            not backup_token
            or len(backup_token) < 32
            or not x_jarvis_backup_token
            or not hmac.compare_digest(backup_token.encode(), x_jarvis_backup_token.encode())
        ):
            raise HTTPException(403, "The desktop's native backup authorization is required.")

    @router.post("/backup", response_model=BackupExportOut, dependencies=[Depends(require_backup_capability)])
    def export_backup(body: BackupExportIn) -> dict:
        if state.data_dir is None:
            raise HTTPException(503, "No on-disk study database is available.")
        destination = _destination(body.output)
        with state.lock:
            if destination.exists() or destination.is_symlink():
                raise HTTPException(409, "Choose a new ZIP filename.")
            try:
                create_backup(state.data_dir / "jarvis.db", destination)
            except FileExistsError as error:
                raise HTTPException(409, "Choose a new ZIP filename.") from error
            except BackupError as error:
                if destination.exists() or destination.is_symlink():
                    raise HTTPException(409, "Choose a new ZIP filename.") from error
                raise HTTPException(422, "The private backup could not be created.") from error
            except (OSError, sqlite3.Error, RuntimeError) as error:
                raise HTTPException(503, "The private backup could not be confirmed.") from error
        return {"saved": True}

    def archive_path(value: str) -> Path:
        path = _destination(value)
        if path.is_symlink() or not path.is_file():
            raise HTTPException(422, "Choose an ordinary local backup ZIP.")
        return path

    @router.post(
        "/backup/inspect", response_model=BackupPreview, dependencies=[Depends(require_backup_capability)]
    )
    def inspect_archive(body: BackupInspectIn) -> dict:
        source = archive_path(body.archive)
        try:
            return inspect_backup(source)
        except (
            BackupError,
            BadZipFile,
            DeflateError,
            ValueError,
            RuntimeError,
            OSError,
            struct.error,
        ) as error:
            raise HTTPException(422, "The backup metadata could not be inspected.") from error

    @router.post(
        "/backup/restore", response_model=BackupRestoreOut, dependencies=[Depends(require_backup_capability)]
    )
    def restore_archive(body: BackupRestoreIn) -> dict:
        if state.data_dir is None:
            raise HTTPException(503, "No on-disk study profile is available.")
        source = archive_path(body.archive)
        destination = _destination(body.output, ".db")
        try:
            if destination.resolve().is_relative_to(state.data_dir.resolve()):
                raise HTTPException(422, "Choose a new database outside the active study profile.")
            members = (destination,) + tuple(
                destination.with_name(destination.name + suffix) for suffix in ("-wal", "-shm", "-journal")
            )

            def occupied() -> bool:
                return any(path.exists() or path.is_symlink() for path in members)

            if occupied():
                raise HTTPException(409, "Choose a new database filename without SQLite sidecars.")
            try:
                restore_backup(
                    source,
                    destination,
                    preview=body.preview.model_dump(),
                    upgrade_v21_to_v27=body.upgrade_schema_21_to_27,
                    upgrade_v22_to_v27=body.upgrade_schema_22_to_27,
                    upgrade_v23_to_v27=body.upgrade_schema_23_to_27,
                    upgrade_v24_to_v27=body.upgrade_schema_24_to_27,
                    upgrade_v25_to_v27=body.upgrade_schema_25_to_27,
                    upgrade_v26_to_v27=body.upgrade_schema_26_to_27,
                )
            except FileExistsError as error:
                raise HTTPException(409, "Choose a new database filename without SQLite sidecars.") from error
            except BackupError as error:
                if occupied():
                    raise HTTPException(
                        409, "Choose a new database filename without SQLite sidecars."
                    ) from error
                raise HTTPException(422, "The backup was changed, invalid, or incompatible.") from error
            except (BadZipFile, DeflateError, ValueError, RuntimeError, struct.error) as error:
                raise HTTPException(422, "The backup was changed, invalid, or incompatible.") from error
        except (OSError, sqlite3.Error) as error:
            raise HTTPException(503, "The new database could not be confirmed.") from error
        return {"restored": True}

    @router.delete("/{category}", response_model=PrivacyOut)
    def delete(category: str, confirm: str = Query(default="")) -> dict:
        if category not in CATEGORY_IDS:
            raise HTTPException(status_code=404, detail="unknown category")
        if confirm != "yes":
            raise HTTPException(status_code=422, detail="Deleting needs explicit confirmation (confirm=yes).")
        with state.lock:
            delete_private_category(state, category)
            return current()

    return router
