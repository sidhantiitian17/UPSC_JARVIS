"""Installable mods: a folder with mod.json plus one script and one stylesheet (docs/mods.md).

This module stores, checks and serves mod text. It never executes it: code runs only inside the
desktop's sandboxed frame. Everything lives under `<data dir>/mods`:

    drop/<id>/                 where a person or a bot puts a mod; never run from here
    installed/<id>/<digest>/   copies of the exact approved content (current and previous)
    data/<id>.<digest>.json    what that version of the mod saved; an update starts from a copy
    data/<id>.json             saved before versions had their own file; only read
    state.json                 which version is current, what the owner allowed, safe mode
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    ValidationError,
    field_validator,
    model_validator,
)

from jarvis.brain.ui_theme import CustomTheme, resolve_theme

SAFE_MODE_ENV = "JARVIS_MODS_SAFE_MODE"
EXAMPLES = Path(__file__).resolve().parent / "examples"
MANIFEST_NAME = "mod.json"
MAX_BYTES = 256 * 1024
MAX_STORAGE = 64 * 1024
MAX_STATE = 1024 * 1024
MAX_DRAFTS = 50
# Windows cannot create folders with these names.
RESERVED = {"con", "prn", "aux", "nul", *(f"{p}{n}" for p in ("com", "lpt") for n in range(1, 10))}

ModId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9]*(-[a-z0-9]+)*$", min_length=2, max_length=40)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Version = Annotated[str, Field(pattern=r"^\d{1,4}\.\d{1,4}\.\d{1,4}$")]
FileName = r"^[A-Za-z0-9_-]{1,40}"
Capability = Literal[
    "study.today", "study.plan", "study.progress", "timer.read", "navigate", "toast", "storage"
]


class ModError(Exception):
    """`status` is the HTTP status; the text is shown to the owner and to an authoring bot."""

    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Slot(Closed):
    slot: Literal["dashboard", "side", "band"]
    title: str = Field(min_length=1, max_length=60)
    height: int = Field(default=200, ge=60, le=600)


class Command(Closed):
    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,31}$")
    title: str = Field(min_length=1, max_length=80)


class Manifest(Closed):
    format: Literal[1]
    id: ModId
    name: str = Field(min_length=1, max_length=60)
    version: Version
    description: str = Field(min_length=1, max_length=300)
    author: str | None = Field(default=None, max_length=80)
    entry: str | None = Field(default=None, pattern=FileName + r"\.js$")
    style: str | None = Field(default=None, pattern=FileName + r"\.css$")
    slots: list[Slot] = Field(default_factory=list, max_length=3)
    commands: list[Command] = Field(default_factory=list, max_length=10)
    capabilities: list[Capability] = Field(default_factory=list, max_length=7)
    theme: CustomTheme | None = None

    @field_validator("id")
    @classmethod
    def usable_folder_name(cls, value):
        if value in RESERVED:
            raise ValueError("this id is a reserved file name on Windows")
        return value

    @model_validator(mode="after")
    def coherent(self):
        for label, names in (
            ("slots", [s.slot for s in self.slots]),
            ("commands", [c.name for c in self.commands]),
            ("capabilities", list(self.capabilities)),
        ):
            if len(set(names)) != len(names):
                raise ValueError(f"{label} must not repeat")
        if self.entry is None:
            if self.slots or self.commands or self.capabilities or self.style:
                raise ValueError("slots, commands, capabilities and style need an entry script")
            if self.theme is None:
                raise ValueError("a mod needs an entry script or a theme")
        if self.theme is not None:
            resolve_theme(self.theme)  # raises when text would be unreadable
        return self


class Package(Closed):
    manifest: Manifest
    script: str
    style: str
    digest: Digest


class Revision(Closed):
    digest: Digest
    version: Version
    enabled: bool = False
    granted: list[Capability] = Field(default_factory=list)
    installed_at: str


class Entry(Closed):
    current: Revision
    previous: Revision | None = None


class State(Closed):
    format: Literal[1] = 1
    safe_mode: bool = False
    mods: dict[ModId, Entry] = Field(default_factory=dict)


class ModView(BaseModel):
    id: str
    digest: str
    manifest: Manifest | None
    enabled: bool
    granted: list[Capability]
    damaged: bool
    previous_version: str | None
    last_error: str | None


class ModDraft(BaseModel):
    source: Literal["drop", "example"]
    id: str
    status: Literal["new", "update", "installed", "invalid"]
    error: str | None = None
    manifest: Manifest | None = None
    digest: str | None = None


class ModsView(BaseModel):
    available: bool
    folder: str | None
    safe_mode: bool
    safe_mode_forced: bool
    state_unreadable: bool
    mods: list[ModView]
    drafts: list[ModDraft]


class Frame(BaseModel):
    id: str
    digest: str
    script: str
    style: str


def _read(folder: Path, name: str, limit: int) -> bytes:
    path = folder / name
    try:
        info = path.lstat()
    except (OSError, ValueError):
        raise ModError(f"{name} is missing", 422) from None
    if not stat.S_ISREG(info.st_mode):
        raise ModError(f"{name} must be a regular file, not a link or folder", 422)
    with path.open("rb") as handle:
        data = handle.read(limit + 1)
    if len(data) > limit:
        raise ModError(f"the mod is larger than {MAX_BYTES // 1024} KB", 422)
    return data


def _text(name: str, data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ModError(f"{name} is not UTF-8 text", 422) from None


def _explain(error: ValidationError) -> str:
    parts = []
    for item in error.errors()[:5]:
        where = ".".join(str(p) for p in item["loc"])
        parts.append(f"{where}: {item['msg']}" if where else item["msg"])
    return "mod.json: " + "; ".join(parts)


def load_package(folder: Path) -> Package:
    """Read only the three files a manifest can name. Anything else in the folder is ignored."""
    try:
        if not stat.S_ISDIR(folder.lstat().st_mode):
            raise ModError("a mod must be a real folder, not a link or file", 422)
    except (OSError, ValueError):  # ValueError: an embedded null byte in the name or path
        raise ModError("the mod folder is missing", 422) from None
    left = MAX_BYTES
    try:
        raw = _read(folder, MANIFEST_NAME, left)
        left -= len(raw)
        try:
            manifest = Manifest.model_validate_json(_text(MANIFEST_NAME, raw))
        except ValidationError as error:
            raise ModError(_explain(error), 422) from None
        script = style = ""
        if manifest.entry:
            data = _read(folder, manifest.entry, left)
            left -= len(data)
            script = _text(manifest.entry, data)
        if manifest.style:
            style = _text(manifest.style, _read(folder, manifest.style, left))
    except OSError:
        raise ModError("the mod files could not be read", 422) from None
    canonical = json.dumps(
        [manifest.model_dump(mode="json"), script, style], sort_keys=True, separators=(",", ":")
    )
    digest = hashlib.sha256(canonical.encode("utf-8", "surrogatepass")).hexdigest()
    return Package(manifest=manifest, script=script, style=style, digest=digest)


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    # newline="" keeps the exact bytes, so the digest is the same on Windows.
    with temp.open("w", encoding="utf-8", newline="") as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, path)


def _write_package(folder: Path, manifest: Manifest, package: Package) -> None:
    _write(folder / MANIFEST_NAME, manifest.model_dump_json(indent=1, exclude_none=True))
    if manifest.entry:
        _write(folder / manifest.entry, package.script)
    if manifest.style:
        _write(folder / manifest.style, package.style)


def _number(version: str) -> tuple[int, int, int]:
    major, minor, patch = (int(part) for part in version.split("."))
    return major, minor, patch


MAX_STORAGE_DEPTH = 100


def _servable(value: JsonValue) -> bool:
    """Whether a saved value can be sent back as UTF-8 JSON without crashing the reply.

    A JS string can hold a lone surrogate, which UTF-8 cannot encode, and nesting
    hundreds deep breaks the reply's own validation. Checked iteratively, so the
    check itself is safe on the values it refuses.
    """
    stack: list[tuple[JsonValue, int]] = [(value, 0)]
    while stack:
        item, depth = stack.pop()
        if depth > MAX_STORAGE_DEPTH:
            return False
        if isinstance(item, str):
            if any(0xD800 <= ord(char) <= 0xDFFF for char in item):
                return False
        elif isinstance(item, dict):
            stack.extend((key, depth + 1) for key in item)
            stack.extend((child, depth + 1) for child in item.values())
        elif isinstance(item, list):
            stack.extend((child, depth + 1) for child in item)
    return True


class ModStore:
    """All mod files for one profile. Has its own lock; never touches SQLite."""

    def __init__(self, data_dir: Path | None, *, forced_safe_mode: bool | None = None):
        self._root = data_dir / "mods" if data_dir else None
        self._forced = os.environ.get(SAFE_MODE_ENV) == "1" if forced_safe_mode is None else forced_safe_mode
        self._lock = threading.RLock()
        self._errors: dict[str, str] = {}

    @property
    def root(self) -> Path:
        if self._root is None:
            raise ModError("Mods need an app data folder.", 503)
        return self._root

    def _load(self) -> tuple[State, bool]:
        """Returns (state, unreadable). Unreadable state means nothing is installed or allowed."""
        try:
            with (self.root / "state.json").open("rb") as handle:
                raw = handle.read(MAX_STATE + 1)
            if len(raw) > MAX_STATE:
                return State(), True
            return State.model_validate_json(raw), False
        except FileNotFoundError:
            return State(), False
        except (OSError, ValueError):
            return State(), True

    def _save(self, state: State) -> None:
        try:
            _write(self.root / "state.json", state.model_dump_json(indent=1))
        except OSError:
            raise ModError("The mods folder could not be written.", 503) from None

    def _entry(self, state: State, mod_id: str) -> Entry:
        entry = state.mods.get(mod_id)
        if entry is None:
            raise ModError("This mod is not installed.", 404)
        return entry

    def _put(self, state: State, mod_id: str, entry: Entry | None) -> State:
        mods = {k: v for k, v in state.mods.items() if k != mod_id}
        if entry is not None:
            mods[mod_id] = entry
        return state.model_copy(update={"mods": dict(sorted(mods.items()))})

    def _installed(self, mod_id: str, revision: Revision) -> Package:
        try:
            package = load_package(self.root / "installed" / mod_id / revision.digest)
        except ModError:
            raise ModError("The installed files are damaged. Install the mod again.") from None
        if package.digest != revision.digest or package.manifest.id != mod_id:
            raise ModError("The installed files changed after you allowed them. Install the mod again.")
        return package

    def _running(self, mod_id: str) -> tuple[Revision, State]:
        state, _ = self._load()
        entry = self._entry(state, mod_id)
        if self._forced or state.safe_mode:
            raise ModError("Safe mode is on, so no mod runs.")
        if not entry.current.enabled:
            raise ModError("This mod is off.")
        return entry.current, state

    # --- reading -----------------------------------------------------------------------------

    def _drafts(self, state: State, source: Literal["drop", "example"], base: Path) -> list[ModDraft]:
        try:
            names = sorted(p.name for p in base.iterdir() if not p.name.startswith((".", "__")))
        except OSError:
            return []
        out = []
        for name in names[:MAX_DRAFTS]:
            try:
                package = self._source(source, name)
            except ModError as error:
                # A folder name that is not UTF-8 arrives with surrogates; shown as-is it
                # would make the whole list unencodable, so replace what cannot be shown.
                shown = name[:80].encode("utf-8", "replace").decode("utf-8")
                out.append(ModDraft(source=source, id=shown, status="invalid", error=str(error)))
                continue
            entry = state.mods.get(name)
            status = (
                "new"
                if entry is None
                else "installed"
                if entry.current.digest == package.digest
                else "update"
            )
            out.append(
                ModDraft(
                    source=source,
                    id=name,
                    status=status,
                    manifest=package.manifest,
                    digest=package.digest,
                )
            )
        return out

    def view(self) -> ModsView:
        if self._root is None:
            return ModsView(
                available=False,
                folder=None,
                safe_mode=True,
                safe_mode_forced=True,
                state_unreadable=False,
                mods=[],
                drafts=[],
            )
        with self._lock:
            state, unreadable = self._load()
            mods = []
            for mod_id, entry in state.mods.items():
                try:
                    manifest = self._installed(mod_id, entry.current).manifest
                except ModError:
                    manifest = None
                mods.append(
                    ModView(
                        id=mod_id,
                        digest=entry.current.digest,
                        manifest=manifest,
                        enabled=entry.current.enabled,
                        granted=entry.current.granted,
                        damaged=manifest is None,
                        previous_version=entry.previous.version if entry.previous else None,
                        last_error=self._errors.get(mod_id),
                    )
                )
            folder = self.root / "drop"
            return ModsView(
                available=True,
                folder=str(folder),
                safe_mode=self._forced or state.safe_mode,
                safe_mode_forced=self._forced,
                state_unreadable=unreadable,
                mods=mods,
                drafts=[
                    *self._drafts(state, "drop", folder),
                    *self._drafts(state, "example", EXAMPLES),
                ],
            )

    def frame(self, mod_id: str, digest: str) -> Frame:
        """Code for the sandboxed frame: only the current, allowed, unchanged version."""
        with self._lock:
            revision, _ = self._running(mod_id)
            if revision.digest != digest:
                raise ModError("This version of the mod is not the current one.")
            package = self._installed(mod_id, revision)
        return Frame(id=mod_id, digest=digest, script=package.script, style=package.style)

    # --- lifecycle ---------------------------------------------------------------------------

    def _source(self, source: Literal["drop", "example"], name: str) -> Package:
        base = EXAMPLES if source == "example" else self.root / "drop"
        if Path(name).name != name or name in ("", ".", "..") or "\\" in name or ":" in name:
            raise ModError("Choose a mod folder by its name.", 422)
        package = load_package(base / name)
        if package.manifest.id != name:
            raise ModError(f'mod.json: id "{package.manifest.id}" must match the folder name', 422)
        return package

    def files_of(self, mod_id: str) -> Package:
        """The installed version of a mod, or the one waiting in the drop folder."""
        with self._lock:
            state, _ = self._load()
            entry = state.mods.get(mod_id)
            return self._installed(mod_id, entry.current) if entry else self._source("drop", mod_id)

    def propose(self, folder: Path, update: str | None = None) -> Package:
        """Put a checked mod in the drop folder for the owner to review. Never installs or allows it."""
        return self._propose(load_package(folder), update)

    def _propose(self, package: Package, update: str | None = None) -> Package:
        """Publish only the captured, already validated package; never reread generator output."""
        manifest = package.manifest
        with self._lock:
            state, _ = self._load()
            drop = self.root / "drop"
            if update is not None:
                if manifest.id != update:
                    raise ModError(f'mod.json: id must stay "{update}"', 422)
                old = self.files_of(update).manifest.version
                if _number(manifest.version) <= _number(old):
                    major, minor, patch = _number(old)
                    if patch == 9999:
                        raise ModError(f"mod.json: version must be higher than {old}", 422)
                    manifest = manifest.model_copy(update={"version": f"{major}.{minor}.{patch + 1}"})
            else:
                taken = {
                    *state.mods,
                    *(p.name for base in (drop, EXAMPLES) if base.is_dir() for p in base.iterdir()),
                }
                base, n = manifest.id, 1
                while manifest.id in taken:
                    n += 1
                    if n > 99:
                        raise ModError("There are too many mods with this name.")
                    manifest = manifest.model_copy(update={"id": f"{base[:37].rstrip('-')}-{n}"})
            manifest = Manifest.model_validate(manifest.model_dump())
            target, fresh = drop / manifest.id, drop / f".{manifest.id}.new"
            try:
                shutil.rmtree(fresh, ignore_errors=True)
                _write_package(fresh, manifest, package)
                if target.exists():
                    shutil.rmtree(target)
                fresh.rename(target)
            except OSError:
                raise ModError("The mods folder could not be written.", 503) from None
            return self._source("drop", manifest.id)

    def install(self, source: Literal["drop", "example"], name: str) -> ModsView:
        with self._lock:
            return self._install(self._source(source, name))

    def install_folder(self, path: str) -> ModsView:
        folder = Path(path)
        if not folder.is_absolute():
            raise ModError("Choose a full folder path.", 422)
        with self._lock:
            return self._install(load_package(folder))

    def _install(self, package: Package) -> ModsView:
        mod_id = package.manifest.id
        state, _ = self._load()
        old = state.mods.get(mod_id)
        same = old is not None and old.current.digest == package.digest
        store = self.root / "installed" / mod_id
        target = store / package.digest
        try:
            _write_package(target, package.manifest, package)
            own = self._data(mod_id, package.digest)
            if old is not None and not own.exists():
                # The old version keeps its file, so going back never meets data it cannot read.
                _write(own, json.dumps(self._saved(mod_id, old.current.digest)))
        except OSError:
            raise ModError("The mods folder could not be written.", 503) from None
        if same:  # also repairs damaged files; the owner's choice for this content stands
            return self.view()
        entry = Entry(
            current=Revision(
                digest=package.digest,
                version=package.manifest.version,
                installed_at=datetime.now(UTC).isoformat(timespec="seconds"),
            ),
            previous=old.current if old else None,
        )
        self._save(self._put(state, mod_id, entry))
        self._errors.pop(mod_id, None)
        keep = {package.digest, old.current.digest if old else package.digest}
        for child in store.iterdir():
            if child.name not in keep:
                shutil.rmtree(child, ignore_errors=True)
        return self.view()

    def enable(self, mod_id: str, digest: str, capabilities: list[str]) -> ModsView:
        with self._lock:
            state, _ = self._load()
            entry = self._entry(state, mod_id)
            if entry.current.digest != digest:
                raise ModError("The mod changed since you reviewed it. Review it again.")
            manifest = self._installed(mod_id, entry.current).manifest
            wanted = set(capabilities)
            if len(wanted) != len(capabilities) or not wanted <= set(manifest.capabilities):
                raise ModError("Only the permissions this mod asks for can be given.")
            granted = [c for c in manifest.capabilities if c in wanted]
            current = entry.current.model_copy(update={"enabled": True, "granted": granted})
            self._save(self._put(state, mod_id, entry.model_copy(update={"current": current})))
            self._errors.pop(mod_id, None)
            return self.view()

    def disable(self, mod_id: str) -> ModsView:
        with self._lock:
            state, _ = self._load()
            entry = self._entry(state, mod_id)
            current = entry.current.model_copy(update={"enabled": False})
            self._save(self._put(state, mod_id, entry.model_copy(update={"current": current})))
            return self.view()

    def rollback(self, mod_id: str) -> ModsView:
        """Swap with the previous version, which keeps the permissions it already had."""
        with self._lock:
            state, _ = self._load()
            entry = self._entry(state, mod_id)
            if entry.previous is None:
                raise ModError("There is no earlier version to go back to.")
            self._installed(mod_id, entry.previous)
            self._save(self._put(state, mod_id, Entry(current=entry.previous, previous=entry.current)))
            self._errors.pop(mod_id, None)
            return self.view()

    def remove(self, mod_id: str) -> ModsView:
        with self._lock:
            state, _ = self._load()
            self._entry(state, mod_id)
            self._save(self._put(state, mod_id, None))
            shutil.rmtree(self.root / "installed" / mod_id, ignore_errors=True)
            try:
                self._shared_data(mod_id).unlink(missing_ok=True)
                for path in (self.root / "data").glob(f"{mod_id}.*.json"):
                    path.unlink(missing_ok=True)
            except OSError:
                raise ModError("The mod was removed, but its saved data could not be deleted.") from None
            self._errors.pop(mod_id, None)
            return self.view()

    def set_safe_mode(self, on: bool) -> ModsView:
        with self._lock:
            if self._forced and not on:
                raise ModError("The app was started in safe mode. Restart it normally to use mods.")
            state, _ = self._load()
            self._save(state.model_copy(update={"safe_mode": on}))
            return self.view()

    def record_error(self, mod_id: str, digest: str, message: str) -> None:
        with self._lock:
            state, _ = self._load()
            if self._entry(state, mod_id).current.digest == digest:
                self._errors[mod_id] = message

    # --- what a mod saves --------------------------------------------------------------------

    def _data(self, mod_id: str, digest: str) -> Path:
        return self.root / "data" / f"{mod_id}.{digest}.json"

    def _shared_data(self, mod_id: str) -> Path:
        return self.root / "data" / f"{mod_id}.json"

    def _saved(self, mod_id: str, digest: str) -> dict[str, JsonValue]:
        path = self._data(mod_id, digest)
        if not path.exists():
            path = self._shared_data(mod_id)
        try:
            with path.open("rb") as handle:
                values = json.loads(handle.read(MAX_STORAGE + 1))
        except (OSError, ValueError, RecursionError):
            return {}
        return values if isinstance(values, dict) and _servable(values) else {}

    def storage(self, mod_id: str) -> dict[str, JsonValue]:
        with self._lock:
            return self._saved(mod_id, self._allow_storage(mod_id).digest)

    def _allow_storage(self, mod_id: str) -> Revision:
        try:
            revision, _ = self._running(mod_id)
        except ModError as error:
            raise ModError(str(error), 404 if error.status == 404 else 403) from None
        if "storage" not in revision.granted:
            raise ModError("This mod may not save data.", 403)
        return revision

    def store(self, mod_id: str, key: str, value: JsonValue) -> dict[str, JsonValue]:
        with self._lock:
            if not _servable({key: value}):
                raise ModError("Only plain JSON values can be saved.", 422)
            digest = self._allow_storage(mod_id).digest
            values = self._saved(mod_id, digest)
            values.pop(key, None)
            if value is not None:
                values[key] = value
            try:
                text = json.dumps(values, ensure_ascii=True, allow_nan=False)
            except (ValueError, RecursionError):
                raise ModError("Only plain JSON values can be saved.", 422) from None
            if len(text) > MAX_STORAGE:
                raise ModError(f"A mod can save at most {MAX_STORAGE // 1024} KB.", 413)
            try:
                _write(self._data(mod_id, digest), text)
            except OSError:
                raise ModError("The mods folder could not be written.", 503) from None
            return values
