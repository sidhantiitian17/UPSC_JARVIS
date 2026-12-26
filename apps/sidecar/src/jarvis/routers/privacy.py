from __future__ import annotations

import hmac
import json
import os
import re
import sqlite3
import struct
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Literal
from zipfile import BadZipFile
from zlib import error as DeflateError

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.brain.agent import chats
from jarvis.privacy.service import category_ids, delete_category, summary
from jarvis.state import AppState
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from jarvis.study_full_copy import (
    clean_lectures,
    create_full_copy,
    files_folder,
    find_files,
    inspect_full_copy,
    read_sources,
    restore_full_copy,
    stage_profile,
)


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
    current_schema_version: int = Field(ge=1)


class BackupRestoreIn(BackupInspectIn):
    output: str = Field(min_length=1, max_length=4096)
    preview: BackupPreview
    # Only for this exact preview: from its schema_version to its current_schema_version.
    approve_upgrade: bool = Field(default=False, strict=True)


class BackupRestoreOut(BaseModel):
    restored: Literal[True]


class FullCopyPlanOut(BaseModel):
    database_bytes: int
    pdfs: int
    pdf_bytes: int
    missing_pdfs: int
    vault_found: bool
    notes: int
    note_bytes: int
    skipped_notes: int


class FullCopyCreateIn(BackupExportIn):
    pdfs: bool = Field(strict=True)
    notes: bool = Field(strict=True)
    lectures: list[dict[str, str]] | None = Field(default=None, max_length=50)


class FullCopyPreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format_version: int = Field(ge=2)
    schema_version: int = Field(ge=1)
    current_schema_version: int = Field(ge=1)
    database_bytes: int = Field(gt=0)
    pdfs: int = Field(ge=0)
    pdf_bytes: int = Field(ge=0)
    notes: int = Field(ge=0)
    note_bytes: int = Field(ge=0)
    lectures: bool
    manifest_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class FullCopyRestoreIn(BackupInspectIn):
    output: str = Field(min_length=1, max_length=4096)
    preview: FullCopyPreview
    approve_upgrade: bool = Field(default=False, strict=True)


class FullCopyResult(BaseModel):
    pdfs: int
    notes: int
    left_out: int


class FullCopyJobOut(BaseModel):
    state: Literal["idle", "running", "done", "failed"]
    done: int = 0
    total: int = 0
    result: FullCopyResult | None = None
    message: str | None = None


class ProfileStageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    database: str = Field(min_length=1, max_length=4096)
    profile: str = Field(min_length=1, max_length=4096)


class ProfileStageOut(BaseModel):
    lectures: bool


UNREADABLE = (BadZipFile, DeflateError, ValueError, RuntimeError, struct.error, sqlite3.Error)


class FullCopyJob:
    """One long copy or restore at a time, off the request thread. Its messages hold no private text."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._now = FullCopyJobOut(state="idle")

    def read(self) -> FullCopyJobOut:
        with self._lock:
            return self._now

    def _progress(self, done: int, total: int) -> None:
        with self._lock:
            self._now = FullCopyJobOut(state="running", done=done, total=total)

    def start(self, work: Callable[[Callable[[int, int], None]], dict[str, int]]) -> FullCopyJobOut:
        with self._lock:
            if self._now.state == "running":
                raise HTTPException(409, "Another copy or restore is still running.")
            self._now = started = FullCopyJobOut(state="running")

        def run() -> None:
            try:
                end = FullCopyJobOut(state="done", result=FullCopyResult(**work(self._progress)))
            except BackupError as error:
                end = FullCopyJobOut(state="failed", message=str(error))
            except FileExistsError:
                end = FullCopyJobOut(state="failed", message="Choose a new name. Nothing was overwritten.")
            except UNREADABLE:
                end = FullCopyJobOut(state="failed", message="The file is damaged or not supported.")
            except BaseException:  # never leave the job looking as if it still ran
                end = FullCopyJobOut(state="failed", message="A file could not be read or written.")
            with self._lock:
                self._now = end

        threading.Thread(target=run, name="full-copy", daemon=True).start()
        return started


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
    chats.forget_sharing(state.conn)  # saved chats may quote what is deleted here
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
                    upgrade=(body.preview.schema_version, body.preview.current_schema_version)
                    if body.approve_upgrade
                    else None,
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

    native = [Depends(require_backup_capability)]
    job = FullCopyJob()

    def profile_folder() -> Path:
        if state.data_dir is None:
            raise HTTPException(503, "No on-disk study profile is available.")
        return state.data_dir

    @router.post("/backup/full/plan", response_model=FullCopyPlanOut, dependencies=native)
    def plan_full_copy() -> dict:
        database = profile_folder() / "jarvis.db"
        with state.lock:
            sources = read_sources(state.conn)
        found = find_files(sources)
        wal = database.with_name(database.name + "-wal")
        return {
            "database_bytes": sum(path.stat().st_size for path in (database, wal) if path.is_file()),
            "pdfs": len(found.pdfs),
            "pdf_bytes": sum(item[3] for item in found.pdfs),
            "missing_pdfs": found.missing_pdfs,
            "vault_found": found.vault_found,
            "notes": len(found.notes),
            "note_bytes": sum(item[2] for item in found.notes),
            "skipped_notes": found.skipped_notes,
        }

    @router.post("/backup/full", response_model=FullCopyJobOut, dependencies=native)
    def start_full_copy(body: FullCopyCreateIn) -> FullCopyJobOut:
        folder = profile_folder()
        output = _destination(body.output)
        if os.path.lexists(output):
            raise HTTPException(409, "Choose a new ZIP filename.")
        if body.lectures is not None:
            try:
                clean_lectures(body.lectures)
            except BackupError as error:
                raise HTTPException(422, str(error)) from error
        with state.lock:
            sources = read_sources(state.conn)
        return job.start(
            lambda progress: create_full_copy(
                folder / "jarvis.db",
                output,
                sources,
                pdfs=body.pdfs,
                notes=body.notes,
                lectures=body.lectures,
                lock=state.lock,
                progress=progress,
            )
        )

    @router.post("/backup/full/inspect", response_model=FullCopyPreview, dependencies=native)
    def inspect_full(body: BackupInspectIn) -> dict:
        try:
            return inspect_full_copy(archive_path(body.archive))
        except (*UNREADABLE, OSError) as error:
            raise HTTPException(422, "The full copy could not be inspected.") from error

    @router.post("/backup/full/restore", response_model=FullCopyJobOut, dependencies=native)
    def start_full_restore(body: FullCopyRestoreIn) -> FullCopyJobOut:
        folder = profile_folder()
        source = archive_path(body.archive)
        output = _destination(body.output, ".db")
        try:
            inside = output.resolve().is_relative_to(folder.resolve())
        except (OSError, RuntimeError) as error:
            raise HTTPException(503, "The chosen folder could not be read.") from error
        if inside:
            raise HTTPException(422, "Choose a new database outside the active study profile.")
        if os.path.lexists(output) or os.path.lexists(files_folder(output)):
            raise HTTPException(409, "Choose a new database filename.")
        preview = body.preview
        versions = (preview.schema_version, preview.current_schema_version)
        return job.start(
            lambda progress: restore_full_copy(
                source,
                output,
                preview=preview.model_dump(),
                upgrade=versions if body.approve_upgrade else None,
                progress=progress,
            )
        )

    @router.get("/backup/full/job", response_model=FullCopyJobOut, dependencies=native)
    def full_copy_job() -> FullCopyJobOut:
        return job.read()

    @router.post("/profile", response_model=ProfileStageOut, dependencies=native)
    def stage(body: ProfileStageIn) -> dict:
        """Prepare a restored database for the next start. The desktop decides whether it is opened."""
        folder = profile_folder()
        database = _destination(body.database, ".db")
        # The same path rules as for a file; the desktop names the new folder itself.
        profile = _destination(body.profile + ".db", ".db").with_suffix("")
        try:
            return stage_profile(database, profile, folder)
        except BackupError as error:
            raise HTTPException(422, str(error)) from error
        except UNREADABLE as error:
            raise HTTPException(422, "The selected file is not a restored study database.") from error
        except OSError as error:
            raise HTTPException(503, "The database could not be copied.") from error

    @router.delete("/{category}", response_model=PrivacyOut)
    def delete(category: str, confirm: str = Query(default="")) -> dict:
        if category not in category_ids():
            raise HTTPException(status_code=404, detail="unknown category")
        if confirm != "yes":
            raise HTTPException(status_code=422, detail="Deleting needs explicit confirmation (confirm=yes).")
        with state.lock:
            delete_private_category(state, category)
            return current()

    return router
