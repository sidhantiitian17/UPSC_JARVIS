"""Shared process-local monotonic authority; storage is owned by each paper service."""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Literal

ClockStatus = Literal["timed", "expired", "recovered", "finished"]
MAX_WALL_MS = 2**63 - 1


class ClockUnavailable(ValueError):
    """The local clock could not support new timed authority."""


@dataclass(frozen=True)
class PaperIdentity:
    namespace: str
    paper_id: str
    started_ms: int
    deadline_ms: int


@dataclass(frozen=True)
class _Anchor:
    identity: PaperIdentity
    last_tick: float
    deadline_tick: float
    expired: bool = False


class PaperClock:
    """One ephemeral anchor. The caller holds its shared AppState lock.

    Sample before a durable start transaction commits, activate only after
    successful COMMIT. No anchor is stored or reconstructed after restart.
    """

    def __init__(self, wall_ms: Callable[[], int], tick: Callable[[], float]):
        self._wall_ms = wall_ms
        self._tick = tick
        self._anchor: _Anchor | None = None
        self._staged: _Anchor | None = None

    def wall_ms(self) -> int:
        try:
            wall = self._wall_ms()
            if type(wall) is not int or not 0 <= wall <= MAX_WALL_MS:
                raise ValueError
        except (ValueError, OverflowError, OSError, RuntimeError, TypeError):
            raise ClockUnavailable("Device clock is unavailable.") from None
        return wall

    def _read_tick(self) -> float:
        try:
            raw = self._tick()
            if type(raw) not in (float, int):
                raise ValueError
            tick = float(raw)
            if not math.isfinite(tick) or tick < 0:
                raise ValueError
        except (ValueError, OverflowError, OSError, RuntimeError, TypeError):
            raise ClockUnavailable("Device monotonic clock is unavailable.") from None
        return tick

    def sample_start(self, namespace: str, paper_id: str, duration_ms: int) -> _Anchor:
        self._staged = None
        started = self.wall_ms()
        tick = self._read_tick()
        if type(duration_ms) is not int or not 0 < duration_ms <= MAX_WALL_MS - started:
            raise ClockUnavailable("Device clock is unavailable.")
        deadline_tick = tick + duration_ms / 1000
        if not math.isfinite(deadline_tick):
            raise ClockUnavailable("Device monotonic clock is unavailable.")
        self._staged = _Anchor(
            PaperIdentity(namespace, paper_id, started, started + duration_ms),
            tick,
            deadline_tick,
        )
        return self._staged

    def activate(self, staged: _Anchor) -> None:
        """Call only after the matching persistent start successfully commits."""
        if staged is not self._staged:
            raise ClockUnavailable("Staged clock sample is no longer current.")
        self._staged = None
        self._anchor = staged

    def invalidate(self) -> None:
        """Retire all local authority after a committed privacy wipe."""
        self._staged = None
        self._anchor = None

    def discard_staged(self, staged: _Anchor) -> None:
        """Invalidate matching staged authority when its durable start aborts."""
        if self._staged is staged:
            self._staged = None

    def clear(self, identity: PaperIdentity) -> None:
        """Retire only the matching anchor, after committed finish or discard."""
        if self._anchor is not None and self._anchor.identity == identity:
            self._anchor = None

    def runtime(self, identity: PaperIdentity, status: ClockStatus) -> tuple[ClockStatus, int | None]:
        if status == "finished":
            self.clear(identity)
            return "finished", None
        if status == "expired":
            self.clear(identity)
            return "expired", 0
        anchor = self._anchor
        if (
            anchor
            and (anchor.identity.namespace, anchor.identity.paper_id)
            == (
                identity.namespace,
                identity.paper_id,
            )
            and anchor.identity != identity
        ):
            # Same logical ID with changed persisted clock identity must not
            # regain old timing authority after an ABA restore.
            self._anchor = None
            anchor = None
        if status == "recovered" or anchor is None or anchor.identity != identity:
            if status == "recovered":
                self.clear(identity)
            try:
                expired = self.wall_ms() >= identity.deadline_ms
            except ClockUnavailable:
                expired = False
            return ("expired", 0) if expired else ("recovered", None)
        if anchor.expired:
            return "expired", 0
        try:
            tick = self._read_tick()
            wall = self.wall_ms()
            if tick < anchor.last_tick:
                raise ClockUnavailable("Device monotonic clock moved backwards.")
        except ClockUnavailable:
            self._anchor = None
            return "recovered", None
        # A device may suspend while its monotonic clock does not advance.
        # Clamp to the earliest observed wall deadline and latch that shorter
        # monotonic deadline. A later wall rollback cannot restore lost time.
        wall_remaining = max(0, identity.deadline_ms - wall)
        deadline = min(anchor.deadline_tick, tick + wall_remaining / 1000)
        remaining = max(0, int((deadline - tick) * 1000))
        self._anchor = replace(anchor, last_tick=tick, deadline_tick=deadline, expired=remaining == 0)
        return ("timed", remaining) if remaining > 0 else ("expired", 0)
