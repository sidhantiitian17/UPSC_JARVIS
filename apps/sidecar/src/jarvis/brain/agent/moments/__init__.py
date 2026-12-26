"""Moments when the assistant may speak by itself. To add one, add a module here.

A module has `KIND` (one word), `RANK` (lowest first; below 50 it comes before the recall gate) and
`look(here)`, which reads only and returns what to say or None. `ALWAYS = True` means that three dismissals do
not silence it. `quiet(here)`, if it is there, silences every suggestion while it is true.
`candidates(here)`, if it is there, is the list that "give me another" walks through; best first.
"""

from __future__ import annotations

import importlib
import pkgutil
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from functools import cache
from types import ModuleType

from jarvis.brain.agent.registry import UiState
from jarvis.brain.agent.say import say
from jarvis.brain.agent.store import Config
from jarvis.planner.last_sixty import ist_today
from jarvis.state import AppState

EARLY = 50


@dataclass(frozen=True)
class Here:
    """What a moment may look at. The caller holds the state lock."""

    state: AppState
    conn: sqlite3.Connection
    now: datetime
    event: str
    ui: UiState
    config: Config
    done: frozenset[str]  # reasons already used today, and silenced kinds

    @property
    def day(self) -> date:
        return ist_today(self.now)

    def tell(self, key: str, **values: object) -> str:
        return say(key, self.config.language, **values)


def short(title: str) -> str:
    """Syllabus titles list their contents after a colon; one line to the owner needs only the name."""
    return title.partition(":")[0].strip()


@dataclass(frozen=True)
class Button:
    action: str
    args: dict
    label: str
    tap: bool = False  # only the owner's own tap runs it, also with "act for me"


@dataclass(frozen=True)
class Found:
    text: str
    why: str
    buttons: tuple[Button, ...]
    more: bool = False  # there is another choice
    detail: str = ""  # makes the reason unique within the kind, for example "exam:last"
    claimed: Callable[[sqlite3.Connection], None] | None = None  # runs once when it is really shown


@cache
def modules() -> tuple[ModuleType, ...]:
    found = [importlib.import_module(f"{__name__}.{m.name}") for m in pkgutil.iter_modules(__path__)]
    return tuple(sorted(found, key=lambda m: (m.RANK, m.KIND)))


def kinds() -> frozenset[str]:
    """Kinds that three dismissals silence."""
    return frozenset(m.KIND for m in modules() if not getattr(m, "ALWAYS", False))


def quiet(here: Here) -> bool:
    return any(m.quiet(here) for m in modules() if hasattr(m, "quiet"))


def other(here: Here, reason: str, turn: int) -> Found | None:
    """Another choice for a suggestion that is on screen, going round the list."""
    for module in modules():
        if module.KIND == reason.partition(":")[0] and hasattr(module, "candidates"):
            found = module.candidates(here)
            return found[turn % len(found)] if len(found) > 1 else None
    return None


def first(here: Here, *, early: bool) -> tuple[str, Found] | None:
    for module in modules():
        if (module.RANK < EARLY) is not early or module.KIND in here.done:
            continue
        found = module.look(here)
        if found is None:
            continue
        reason = f"{module.KIND}:{found.detail}" if found.detail else module.KIND
        if reason not in here.done:
            return reason, found
    return None
