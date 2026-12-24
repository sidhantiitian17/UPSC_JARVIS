"""Private owner-local interview ASR fixture contract; no capture or real engine.

The host must instantiate at most one broker, keep its capabilities private,
and synchronously revoke on turn/route/privacy changes. No route is exposed.
"""

from __future__ import annotations

import math
import re
import secrets
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from threading import Lock
from typing import Literal
from weakref import ReferenceType, ref

MAX_PCM_BYTES = 60 * 16_000 * 2
CAPTURE_LIFETIME_S = 120.0
TOKEN = re.compile(r"[0-9a-f]{32}\Z")


@dataclass(frozen=True, slots=True)
class Audio:
    pcm: bytes = field(repr=False)
    sample_rate: int
    channels: int
    bits: int
    encoding: str


@dataclass(frozen=True, slots=True)
class Turn:
    session_id: str = field(repr=False)
    question_id: str = field(repr=False)
    privacy_nonce: str = field(repr=False)
    generation: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class CaptureTicket:
    turn: Turn = field(repr=False)
    nonce: str = field(repr=False)
    issued_at: float = field(repr=False)
    expires_at: float = field(repr=False)


Status = Literal["not_configured", "stale", "busy", "invalid_audio", "unavailable", "editable_suggestion"]


@dataclass(frozen=True, slots=True, weakref_slot=True)
class Result:
    status: Status
    text: str | None = field(default=None, repr=False)
    receipt: CaptureTicket | None = field(default=None, repr=False)


def _valid_audio(audio: Audio) -> bool:
    return (
        type(audio) is Audio
        and type(audio.sample_rate) is int
        and audio.sample_rate == 16_000
        and type(audio.channels) is int
        and audio.channels == 1
        and type(audio.bits) is int
        and audio.bits == 16
        and type(audio.encoding) is str
        and audio.encoding == "pcm_s16le"
        and type(audio.pcm) is bytes
        and 0 < len(audio.pcm) <= MAX_PCM_BYTES
        and len(audio.pcm) % 2 == 0
        and any(audio.pcm)
    )


def _editable_text(output: object) -> str | None:
    if type(output) is not dict or set(output) != {"text"} or type(output["text"]) is not str:
        return None
    text = output["text"]
    if not 0 < len(text) <= 1200 or not text.strip():
        return None
    # Editable text, not commands/HTML. Refuse control characters and invalid
    # Unicode without claiming a semantic or language-quality check.
    if any(unicodedata.category(c) in {"Cc", "Cs"} and c not in ("\n", "\t") for c in text):
        return None
    try:
        if len(text.encode("utf-8", errors="strict")) > 4800:
            return None
    except UnicodeError:
        return None
    return text


class LocalAsrContract:
    """In-process injected fixture callable only. No production runtime.

    Owner/capability booleans must originate from a trusted host, never from
    renderer/model input. This fixture seam cannot prove OS mic permission,
    process sandboxing, speech detection, ASR accuracy or worker termination.
    """

    def __init__(
        self,
        *,
        fixture_runner: Callable[[Audio], object] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._runner = fixture_runner
        self._clock = clock
        self._lock = Lock()
        self._turn: Turn | None = None
        self._ticket: CaptureTicket | None = None
        self._active: Turn | None = None
        self._completed: ReferenceType[Result] | None = None
        self._last_clock: float | None = None

    @property
    def status(self) -> Literal["not_configured", "fixture_only"]:
        return "not_configured" if self._runner is None else "fixture_only"

    def _clear_authority(self) -> None:
        # Caller holds the lock. A running worker lease remains owned until
        # its real return, even when its clock/turn authority is retired.
        self._turn = None
        self._ticket = None
        self._completed = None

    def _now(self) -> float | None:
        # Caller holds the lock. A backwards/invalid observation revokes
        # exact old capabilities and cannot be repaired by replaying a later
        # valid number. Keep the high water mark until a fresh observation.
        try:
            value = self._clock()
            if type(value) not in (int, float) or not math.isfinite(value):
                raise ValueError
            now = float(value)
            if self._last_clock is not None and now < self._last_clock:
                raise ValueError
            self._last_clock = now
            return now
        except Exception:
            self._clear_authority()
            return None

    def open_turn(self, session_id: str, question_id: str, privacy_nonce: str) -> Turn:
        with self._lock:
            # Even a malformed context transition retires prior authority.
            self._clear_authority()
            if not all(
                type(v) is str and TOKEN.fullmatch(v) for v in (session_id, question_id, privacy_nonce)
            ):
                raise ValueError("Invalid local interview turn.")
            self._turn = Turn(session_id, question_id, privacy_nonce, secrets.token_hex(16))
            return self._turn

    def revoke(self) -> None:
        with self._lock:
            self._clear_authority()
            # Do not release the heavy job lease on cancellation. An actual
            # isolated worker must enforce termination independently.

    def authorize_capture(
        self, turn: Turn, *, owner_confirmed: bool, mic_capability_confirmed: bool
    ) -> CaptureTicket | None:
        with self._lock:
            if (
                self._runner is None
                or type(turn) is not Turn
                or turn is not self._turn
                or owner_confirmed is not True
                or mic_capability_confirmed is not True
                or self._active is turn
            ):
                return None
            now = self._now()
            if now is None:
                return None
            expiry = now + CAPTURE_LIFETIME_S
            if not math.isfinite(expiry) or expiry <= now:
                self._clear_authority()
                return None
            self._completed = None
            self._ticket = CaptureTicket(turn, secrets.token_hex(16), now, expiry)
            return self._ticket

    def transcribe(self, ticket: CaptureTicket | None, audio: Audio) -> Result:
        with self._lock:
            if self._runner is None:
                return Result("not_configured")
            if ticket is None or ticket is not self._ticket or ticket.turn is not self._turn:
                return Result("stale")
            now = self._now()
            if now is None or not ticket.issued_at <= now < ticket.expires_at:
                self._ticket = None
                return Result("stale")
            if self._active is not None:
                return Result("busy")
            # Single attempt, even malformed. Nothing persists beyond this
            # call; neither payload nor transcript is retained by the broker.
            self._ticket = None
            if not _valid_audio(audio):
                return Result("invalid_audio")
            self._active = ticket.turn
        text = None
        completed = None
        try:
            text = _editable_text(self._runner(audio))
        except Exception:
            # No runner diagnostic or private text crosses the boundary.
            pass
        finally:
            with self._lock:
                self._active = None
                now = self._now()
                current = (
                    now is not None
                    and self._turn is ticket.turn
                    and ticket.issued_at <= now < ticket.expires_at
                )
                if current and text is not None:
                    completed = Result("editable_suggestion", text, ticket)
                    # Identity only: no strong reference to the private result
                    # or its text is retained by the broker.
                    self._completed = ref(completed)
        if not current:
            return Result("stale")
        return completed if completed is not None else Result("unavailable")

    def can_present(self, ticket: CaptureTicket, result: Result) -> bool:
        """Final host-side presentation guard, before actual UI attachment.

        Call on the owner event loop after asynchronous handoff; revoke and
        unmount UI on changes. A weak result identity is consumed once; no text
        or strong result reference is retained.
        """
        with self._lock:
            now = self._now()
            if (
                now is None
                or type(ticket) is not CaptureTicket
                or type(result) is not Result
                or result.status != "editable_suggestion"
                or result.receipt is not ticket
                or self._completed is None
                or self._completed() is not result
                or self._turn is not ticket.turn
            ):
                return False
            # Exact worker-returned object and single presentation. Expired
            # receipts are consumed too, so a clock change cannot revive one.
            self._completed = None
            return ticket.issued_at <= now < ticket.expires_at
