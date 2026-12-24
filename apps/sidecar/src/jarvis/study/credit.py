"""How much of a claimed focus time a session can actually be credited with."""

from __future__ import annotations

from datetime import datetime

# The reader's timer and the sidecar's start stamp are not taken at the same instant.
FOCUS_GRACE_SECONDS = 60
MAX_FOCUS_SECONDS = 86400


def credited_focus_seconds(claimed: int | None, started_at: str, now: datetime) -> int:
    """Clamp rather than refuse, so a wrong timer can never strand a running session.

    Pauses only make focused time smaller than wall time, so a smaller claim is kept.
    """
    elapsed = max(0, int((now - datetime.fromisoformat(started_at)).total_seconds()))
    if claimed is None:
        return min(elapsed, MAX_FOCUS_SECONDS)
    return min(claimed, elapsed + FOCUS_GRACE_SECONDS, MAX_FOCUS_SECONDS)
