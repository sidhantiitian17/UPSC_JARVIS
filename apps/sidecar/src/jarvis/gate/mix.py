"""How one recall check is divided: about 70% pages read, 20% due cards, 10% application questions.

Only the first part is scored. The other two are sized from it, so a longer reading gets more of each.
"""

from __future__ import annotations

MAX_DUE = 9


def due_target(scored: int) -> int:
    return min(MAX_DUE, round(scored * 2 / 7))


def application_target(scored: int) -> int:
    return max(1, round(scored / 7)) if scored else 0
