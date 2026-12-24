"""One ephemeral typed intention proposal. Caller must hold the owning AppState lock."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from secrets import token_hex
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.planner import intention

TTL_SECONDS = 300


def current_time() -> datetime:
    return datetime.now(UTC)


class ActionConflict(ValueError):
    pass


class ProposeIntention(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    available_minutes: intention.Minutes
    subject_id: intention.SubjectId


class ActionRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    nonce: str = Field(pattern=r"^[a-f0-9]{32}$")
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")


class ConfirmAction(ActionRef):
    confirmed: bool = Field(strict=True)


class PendingIntention(ActionRef):
    kind: Literal["tomorrow-intention"] = "tomorrow-intention"
    action: intention.SaveIntention
    subject_title: str
    previous: intention.IntentionOut | None
    expires_at: datetime


@dataclass(frozen=True)
class PairingAuthority:
    """Private, server-issued binding; never accepted in external tool arguments."""

    grant_identity: bytes
    expires_tick: float
    remaining_seconds: float
    is_current: Callable[[], bool]


class IntentionActionBroker:
    """No runtime tool loop or generic dispatch. Proposal state is process-local and transient."""

    def __init__(self) -> None:
        self._pending: PendingIntention | None = None
        self._expires_tick: float = 0
        self._authority: PairingAuthority | None = None

    def pending(self) -> PendingIntention | None:
        if self._pending and (
            monotonic() >= self._expires_tick
            or current_time() >= self._pending.expires_at
            or (self._authority is not None and not self._authority.is_current())
        ):
            self._pending = None
            self._authority = None
        # No mutable object shared with independent callers.
        return self._pending.model_copy(deep=True) if self._pending else None

    def propose(
        self,
        conn: sqlite3.Connection,
        body: ProposeIntention,
        *,
        authority: PairingAuthority | None = None,
    ) -> PendingIntention:
        if self.pending() is not None:
            raise ActionConflict("Review or cancel the current proposal first.")
        if authority is not None and (authority.remaining_seconds <= 0 or not authority.is_current()):
            raise ActionConflict("Pairing is no longer active.")
        ttl = min(TTL_SECONDS, authority.remaining_seconds) if authority else TTL_SECONDS
        now = current_time()
        current = intention.snapshot(conn, now)
        title = next((subject.title for subject in current.subjects if subject.id == body.subject_id), None)
        if title is None:
            raise ValueError("Choose a current syllabus subject.")
        action = intention.SaveIntention(
            **body.model_dump(),
            target_date=current.tomorrow_date,
            expected_revision=current.tomorrow.revision if current.tomorrow else None,
        )
        proposal = PendingIntention(
            nonce=token_hex(16),
            digest="0" * 64,
            action=action,
            subject_title=title,
            previous=current.tomorrow,
            expires_at=now + timedelta(seconds=ttl),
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
                ensure_ascii=True,
            ).encode()
        ).hexdigest()
        self._pending = proposal.model_copy(update={"digest": digest})
        self._expires_tick = monotonic() + ttl
        self._authority = authority
        return self._pending.model_copy(deep=True)

    def _consume(self, ref: ActionRef) -> tuple[PendingIntention, PairingAuthority | None]:
        pending = self.pending()
        if not pending or (ref.nonce, ref.digest) != (pending.nonce, pending.digest):
            raise ActionConflict("Proposal is missing, expired or changed.")
        authority = self._authority
        self._pending = None
        self._authority = None
        return pending, authority

    def cancel(self, ref: ActionRef) -> None:
        self._consume(ref)

    def confirm(self, conn: sqlite3.Connection, ref: ConfirmAction) -> intention.IntentionSnapshot:
        if ref.confirmed is not True:
            raise ValueError("Explicit confirmation required.")
        pending, authority = self._consume(ref)
        with transaction(conn):
            now = current_time()
            if monotonic() >= self._expires_tick or now >= pending.expires_at:
                raise ActionConflict("The confirmation expired while waiting.")
            current = intention.snapshot(conn, now)
            if current.tomorrow_date != pending.action.target_date or current.tomorrow != pending.previous:
                raise ActionConflict("Tomorrow's day or saved intention changed.")
            title = next(
                (subject.title for subject in current.subjects if subject.id == pending.action.subject_id),
                None,
            )
            if title != pending.subject_title:
                raise ActionConflict("The proposed syllabus subject changed.")
            if authority is not None and not authority.is_current():
                raise ActionConflict("The originating pairing is no longer active.")
            return intention.save(conn, pending.action, now)
