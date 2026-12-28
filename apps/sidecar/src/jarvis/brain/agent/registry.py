"""Typed actions the agent may use. To add a feature, add a module in `actions/` with `register(registry)`."""

from __future__ import annotations

import importlib
import pkgutil
import re
import sqlite3
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from jarvis.state import AppState

NAME = re.compile(r"[a-z][a-z0-9]*(?:[._][a-z0-9]+)+")

Screen = Literal[
    "today",
    "study",
    "syllabus",
    "pyq",
    "mains",
    "ca",
    "interview",
    "browser",
    "insights",
    "mods",
    "agent",
    "settings",
]
TimerStatus = Literal["idle", "running", "paused", "expired"]


class Risk(StrEnum):
    READ = "read"  # runs
    REVERSIBLE = "reversible"  # runs, logged, undoable
    CONFIRM = "confirm"  # destructive, leaves the PC, irreversible or changes code: owner's tap only


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UiState(Closed):
    """What the desktop reports about itself. Never trusted as permission."""

    screen: Screen | None = None
    timer: TimerStatus = "idle"
    timer_kind: Literal["focus", "break"] | None = None
    timer_ended_at: AwareDatetime | None = None


class Effect(Closed):
    """Something the desktop window does after the engine accepted the action."""

    type: Literal["navigate", "open_book", "timer", "open_question", "player"]
    screen: Screen | None = None
    document_id: int | None = None
    page: int | None = None
    op: (
        Literal["start_focus", "start_break", "pause", "resume", "stop"]
        | Literal["search", "start", "music", "open", "play", "next", "now"]
        | None
    ) = Field(default=None, description="For the timer, or for the player (pause is both)")
    minutes: int | None = Field(default=None, description="Length of a started timer block")
    question_id: str | None = None
    source: Literal["youtube", "music"] | None = None
    query: str | None = None
    video_id: str | None = None
    pick: int | None = Field(default=None, description="Place in the last player search, from 1")


@dataclass(frozen=True)
class Context:
    state: AppState
    ui: UiState
    now: datetime

    @property
    def conn(self) -> sqlite3.Connection:
        return self.state.conn


@dataclass(frozen=True)
class Outcome:
    summary: str
    lines: list[str] = field(default_factory=list)
    effects: list[Effect] = field(default_factory=list)
    undo: dict | None = None  # JSON payload for the action's undo


class ActionError(ValueError):
    """A refusal whose message is safe to show."""


@dataclass(frozen=True)
class Action:
    name: str
    title: str
    description: str
    risk: Risk
    args: type[BaseModel]
    run: Callable[[Context, Any], Outcome]
    describe: Callable[[Context, Any], str] | None = None  # exact effect, shown on the confirm card
    undo: Callable[[Context, dict], Outcome] | None = None
    asks: Callable[[Context, Any], bool] | None = None  # needs the owner's tap as things are now
    ui_only: bool = False  # only moves the window or its timer; saves nothing
    only_opens: bool = False  # window-only; foreign-text steering still needs a tap
    untrusted: bool = False  # returns text written by someone else (books, feeds, papers)
    private_args: frozenset[str] = frozenset()  # logged as a length only
    takes_lock: bool = False  # handler manages state.lock itself (it may call a model)

    def schema(self) -> dict:
        return self.args.model_json_schema()


class Registry:
    def __init__(self) -> None:
        self._actions: dict[str, Action] = {}

    def add(self, action: Action) -> None:
        if not NAME.fullmatch(action.name) or action.name in self._actions:
            raise ValueError(f"invalid or duplicate action name {action.name!r}")
        if action.args.model_config.get("extra") != "forbid":
            raise ValueError(f"{action.name}: arguments must be a closed model")
        if action.risk is Risk.CONFIRM and action.describe is None:
            raise ValueError(f"{action.name}: a confirm action must describe its exact effect")
        if action.risk is Risk.REVERSIBLE and action.undo is None and not action.ui_only:
            raise ValueError(f"{action.name}: a reversible change needs an undo")
        if action.asks is not None and action.describe is None:
            raise ValueError(f"{action.name}: a step that may ask must describe its exact effect")
        if action.only_opens and not (action.ui_only and action.risk is Risk.REVERSIBLE):
            raise ValueError(f"{action.name}: only a window step can be marked as opening something")
        if action.untrusted and action.risk is not Risk.READ:
            raise ValueError(f"{action.name}: only reads may return outside text")
        if action.takes_lock and action.risk is not Risk.READ:
            raise ValueError(f"{action.name}: state changes must use atomic authority")
        self._actions[action.name] = action

    def get(self, name: str) -> Action | None:
        return self._actions.get(name)

    def __iter__(self) -> Iterator[Action]:
        return iter(sorted(self._actions.values(), key=lambda a: a.name))


class ActionInfo(BaseModel):
    name: str
    title: str
    description: str
    risk: Risk
    args_schema: dict = Field(description="Closed JSON Schema for the arguments")


def build_registry() -> Registry:
    """Every module in `actions/` registers itself. A broken module fails loudly at startup and in tests."""
    from jarvis.brain.agent import actions

    registry = Registry()
    for module in sorted(pkgutil.iter_modules(actions.__path__), key=lambda m: m.name):
        importlib.import_module(f"{actions.__name__}.{module.name}").register(registry)
    return registry
