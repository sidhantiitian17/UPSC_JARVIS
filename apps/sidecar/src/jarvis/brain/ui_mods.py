"""Owner-reviewed presentation preferences; one-level undo, not an audit history."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime, timedelta
from secrets import token_hex
from time import monotonic
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.brain.action_broker import PairingAuthority
from jarvis.brain.ui_theme import PresetTheme, Theme, ThemeInput, resolve_theme, upgraded
from jarvis.db.migrate import transaction

KEY = "ui_mod_profile_v1"
TTL = 300
MAX_PROFILE_BYTES = 4096
HASH_CHUNK = 8192
NATURAL_COMMANDS = {
    "put review first": "/mods today review-first",
    "put planning first": "/mods today plan-first",
    "set reader zoom to 125%": "/mods zoom 125",
    "set reader zoom to 100%": "/mods zoom 100",
    "set reader zoom to fit": "/mods zoom fit",
    "make reader compact": "/mods density compact",
    "make reader comfortable": "/mods density comfortable",
    "reset experience mods": "/mods reset",
    "undo experience mod": "/mods undo",
}
Priority = Literal["balanced", "plan-first", "review-first"]
Zoom = Literal["fit", "100", "125"]
Density = Literal["comfortable", "compact"]
Locale = Literal["en", "hi"]
Revision = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Profile(Closed):
    today_priority: Priority = "balanced"
    reader_default_zoom: Zoom = "fit"
    reader_density: Density = "comfortable"
    theme: Theme | None = None
    locale: Locale = "en"


class CommonPatch(Closed):
    today_priority: Priority | None = None
    reader_default_zoom: Zoom | None = None
    reader_density: Density | None = None
    theme: ThemeInput | None = None

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_fields_set or any(
            getattr(self, key) is None for key in self.model_fields_set if key != "theme"
        ):
            raise ValueError("Choose at least one non-null preference.")
        return self


class Patch(CommonPatch):
    """Owner-local preference patch; locale cannot be proposed by a paired agent."""

    locale: Locale | None = None


class AgentPatch(CommonPatch):
    """One typed non-null preference; no agent reset, undo or textual command."""

    model_config = ConfigDict(json_schema_extra={"minProperties": 1, "maxProperties": 1})

    @model_validator(mode="after")
    def single_preference(self):
        if len(self.model_fields_set) != 1 or any(
            getattr(self, key) is None for key in self.model_fields_set
        ):
            raise ValueError("Choose exactly one non-null preference.")
        return self


class CommandIn(Closed):
    command: str = Field(min_length=1, max_length=80)
    expected_revision: Revision | None


class PatchIn(Closed):
    patch: Patch
    expected_revision: Revision | None


class Ref(Closed):
    nonce: Revision
    digest: Digest


class Confirm(Ref):
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def require_owner_true(cls, value):
        if value is not True:
            raise ValueError("Explicit owner confirmation required.")
        return value


class Proposal(Ref):
    kind: Literal["patch", "reset", "undo"]
    origin: Literal["owner-local", "paired-agent"]
    before: Profile
    after: Profile
    expected_revision: Revision | None
    expires_at: datetime


class View(Closed):
    profile: Profile
    revision: Revision | None
    can_undo: bool
    pending: Proposal | None


class Stored(Closed):
    profile: Profile
    revision: Revision
    previous: Profile | None

    @model_validator(mode="before")
    @classmethod
    def first_looks(cls, value):
        """Version 1 looks are read as today's. Reading never writes; the next change saves them."""
        if not isinstance(value, dict):
            return value

        def old(profile) -> bool:
            theme = profile.get("theme") if isinstance(profile, dict) else None
            return isinstance(theme, dict) and theme.get("palette_version") == 1

        def new(profile: dict, keep_own: bool) -> dict:
            try:
                return {**profile, "theme": upgraded(profile["theme"], keep_own=keep_own)}
            except KeyError:
                raise ValueError("Incomplete stored look.") from None

        profile, previous = value.get("profile"), value.get("previous")
        if old(previous):
            previous = new(previous, True)
        if old(profile):
            if profile["theme"].get("mode") == "custom":
                previous = new(profile, True)
            profile = new(profile, False)
        return {**value, "profile": profile, "previous": previous}

    @field_validator("profile", "previous", mode="before")
    @classmethod
    def full_profile(cls, value):
        if isinstance(value, dict):
            full = set(Profile.model_fields)
            if set(value) == full - {"theme", "locale"}:
                return {**value, "theme": None, "locale": "en"}  # exact legacy shape
            if set(value) == full - {"locale"}:
                return {**value, "locale": "en"}  # exact pre-locale theme shape
            if set(value) != full:
                raise ValueError("Incomplete stored profile.")
        return value


class RecoveryPreview(Closed):
    available: bool
    fingerprint: Digest | None


class RecoverIn(Closed):
    fingerprint: Digest
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def require_owner_true(cls, value):
        if value is not True:
            raise ValueError("Explicit owner confirmation required.")
        return value


class ModConflict(ValueError):
    pass


def _load(conn: sqlite3.Connection) -> Stored | None:
    row = conn.execute(
        "select typeof(value_json), length(cast(value_json as blob)), "
        "substr(cast(value_json as blob),1,?) from setting where key=?",
        (MAX_PROFILE_BYTES + 1, KEY),
    ).fetchone()
    if row is None:
        return None
    try:
        if row[0] != "text" or row[1] > MAX_PROFILE_BYTES:
            raise ValueError
        return Stored.model_validate_json(row[2])
    except (ValueError, TypeError):
        raise ModConflict("Presentation profile unavailable.") from None


def _fingerprint(conn: sqlite3.Connection) -> str:
    # Caller holds a DB transaction. Read entire exact raw value in bounded
    # chunks; never send it to a client or attempt to parse oversize JSON.
    storage_type, rowid, length = conn.execute(
        "select typeof(value_json), rowid, length(cast(value_json as blob)) from setting where key=?",
        (KEY,),
    ).fetchone()
    digest = hashlib.sha256(f"{storage_type}:{length}:".encode("ascii"))
    if storage_type in ("text", "blob"):
        with conn.blobopen("setting", "value_json", rowid, readonly=True) as value:
            while chunk := value.read(HASH_CHUNK):
                digest.update(chunk)
    else:
        raw = conn.execute("select cast(value_json as blob) from setting where key=?", (KEY,)).fetchone()[0]
        digest.update(raw or b"")
    return digest.hexdigest()


def _now() -> datetime:
    return datetime.now(UTC)


def _revision(stored: Stored | None) -> str | None:
    return stored.revision if stored else None


class ModBroker:
    """Caller holds AppState.lock. Durable preference, process-local proposal."""

    def __init__(self):
        self._pending: Proposal | None = None
        self._expires_tick = 0.0
        self._authority: PairingAuthority | None = None

    def _valid_pending(self, stored: Stored | None) -> Proposal | None:
        if self._pending and (
            monotonic() >= self._expires_tick
            or _now() >= self._pending.expires_at
            or (self._authority is not None and not self._authority.is_current())
            or _revision(stored) != self._pending.expected_revision
            or (stored.profile if stored else Profile()) != self._pending.before
        ):
            self._pending = None
            self._authority = None
        return self._pending

    def view(self, conn: sqlite3.Connection) -> View:
        stored = _load(conn)
        return View(
            profile=stored.profile if stored else Profile(),
            revision=_revision(stored),
            can_undo=stored is not None and stored.previous is not None,
            pending=self._valid_pending(stored),
        )

    def command(self, conn: sqlite3.Connection, request: CommandIn) -> Proposal:
        # Anchored, printable ASCII only. No partial matching or model-derived
        # text interpretation; even newlines, quotations and conjunctions fail.
        if any(not 32 <= ord(char) <= 126 for char in request.command):
            raise ValueError("Use a supported /mods command.")
        normalized = " ".join(request.command.split())
        canonical = NATURAL_COMMANDS.get(normalized.lower(), normalized)
        parts = canonical.split()
        if parts == ["/mods", "reset"]:
            return self.propose(conn, request.expected_revision, kind="reset")
        if parts == ["/mods", "undo"]:
            return self.propose(conn, request.expected_revision, kind="undo")
        if len(parts) == 3 and parts[0] == "/mods" and parts[1] in ("theme", "font", "text-scale"):
            current = self.view(conn).profile.theme
            if parts[1] == "theme":
                if parts[2] == "legacy":
                    return self.propose(conn, request.expected_revision, patch=Patch(theme=None))
                raw = PresetTheme.model_validate(
                    {
                        "mode": parts[2],
                        "font": current.font if current else "inter",
                        "text_scale": current.text_scale if current else 100,
                    }
                )
            else:
                if current is None:
                    raise ValueError("Choose a theme preset first.")
                input_type = type(current.input_theme())
                values = current.input_theme().model_dump()
                if parts[1] == "font":
                    values["font"] = parts[2]
                else:
                    if parts[2] not in ("100", "112", "125", "150", "175", "200"):
                        raise ValueError("Choose a text scale preset.")
                    values["text_scale"] = int(parts[2])
                raw = input_type.model_validate(values)
            return self.propose(conn, request.expected_revision, patch=Patch(theme=raw))
        names = {
            "today": "today_priority",
            "zoom": "reader_default_zoom",
            "density": "reader_density",
            "locale": "locale",
        }
        if len(parts) != 3 or parts[0] != "/mods" or parts[1] not in names:
            raise ValueError("Use a supported /mods command.")
        patch = Patch.model_validate({names[parts[1]]: parts[2]})
        return self.propose(conn, request.expected_revision, patch=patch)

    def propose(
        self,
        conn: sqlite3.Connection,
        expected_revision: str | None,
        *,
        kind: Literal["patch", "reset", "undo"] = "patch",
        patch: Patch | AgentPatch | None = None,
        authority: PairingAuthority | None = None,
    ) -> Proposal:
        if authority is not None and (
            kind != "patch"
            or not isinstance(patch, AgentPatch)
            or authority.remaining_seconds <= 0
            or not authority.is_current()
        ):
            raise ModConflict("Pairing unavailable or proposal invalid.")
        ttl = min(TTL, authority.remaining_seconds) if authority else TTL
        stored = _load(conn)
        if _revision(stored) != expected_revision or self._valid_pending(stored):
            raise ModConflict("Refresh the current profile or review the pending proposal.")
        before = stored.profile if stored else Profile()
        if kind == "undo":
            if not stored or stored.previous is None:
                raise ModConflict("No previous profile to restore.")
            after = stored.previous
        elif kind == "reset":
            after = Profile()
        elif patch is not None:
            values = patch.model_dump(exclude_unset=True, exclude={"theme"})
            if "theme" in patch.model_fields_set:
                values["theme"] = resolve_theme(patch.theme) if patch.theme is not None else None
            after = Profile.model_validate({**before.model_dump(), **values})
        else:
            raise ValueError("Choose a presentation preference.")
        if before == after:
            raise ModConflict("The requested profile is already active.")
        proposal = Proposal(
            nonce=token_hex(16),
            digest="0" * 64,
            kind=kind,
            origin="paired-agent" if authority else "owner-local",
            before=before,
            after=after,
            expected_revision=expected_revision,
            expires_at=_now() + timedelta(seconds=ttl),
        )
        digest = hashlib.sha256(
            json.dumps(
                {
                    "proposal": proposal.model_dump(mode="json", exclude={"digest"}),
                    "authority": {
                        "grant": authority.grant_identity.hex(),
                        "expires_tick": authority.expires_tick,
                    }
                    if authority
                    else None,
                },
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        if authority is not None and not authority.is_current():
            raise ModConflict("Originating pairing is no longer active.")
        self._pending = proposal.model_copy(update={"digest": digest})
        self._expires_tick = monotonic() + ttl
        self._authority = authority
        return self._pending

    def _consume(self, stored: Stored | None, ref: Ref) -> tuple[Proposal, PairingAuthority | None]:
        pending = self._valid_pending(stored)
        if not pending or (pending.nonce, pending.digest) != (ref.nonce, ref.digest):
            raise ModConflict("Proposal missing, changed or expired.")
        authority = self._authority
        self._pending = None
        self._authority = None
        return pending, authority

    def recovery_preview(self, conn: sqlite3.Connection) -> RecoveryPreview:
        with transaction(conn):
            try:
                _load(conn)
            except ModConflict:
                return RecoveryPreview(available=True, fingerprint=_fingerprint(conn))
            return RecoveryPreview(available=False, fingerprint=None)

    def recover(self, conn: sqlite3.Connection, body: RecoverIn) -> View:
        with transaction(conn):
            try:
                _load(conn)
            except ModConflict:
                if _fingerprint(conn) != body.fingerprint:
                    raise ModConflict("Recovery preview changed.") from None
            else:
                raise ModConflict("There is no invalid profile to recover.")
            row = Stored(profile=Profile(), revision=uuid4().hex, previous=None)
            conn.execute("update setting set value_json=? where key=?", (row.model_dump_json(), KEY))
            self._pending = None
            self._authority = None
        return self.view(conn)

    def reject(self, conn: sqlite3.Connection, ref: Ref) -> View:
        self._consume(_load(conn), ref)
        return self.view(conn)

    def confirm(self, conn: sqlite3.Connection, ref: Confirm) -> View:
        with transaction(conn):
            pending, authority = self._consume(_load(conn), ref)
            if monotonic() >= self._expires_tick or _now() >= pending.expires_at:
                raise ModConflict("Proposal expired.")
            stored = Stored(
                profile=pending.after,
                revision=uuid4().hex,
                previous=None if pending.kind == "undo" else pending.before,
            )
            if authority is not None and not authority.is_current():
                raise ModConflict("Originating pairing is no longer active.")
            conn.execute(
                "insert into setting values (?,?) on conflict(key) "
                "do update set value_json=excluded.value_json",
                (KEY, stored.model_dump_json()),
            )
        return self.view(conn)
