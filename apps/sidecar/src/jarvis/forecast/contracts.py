"""Small immutable contracts for point-in-time metadata; no document text is required."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from math import isfinite

_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}")
KINDS = frozenset(("pyq", "current_affairs"))


def check_id(value: str, name: str) -> None:
    """Identifiers are opaque tokens, not URLs, paths, or document excerpts."""
    if not isinstance(value, str) or not _ID.fullmatch(value):
        raise ValueError(f"invalid {name}")


def check_date(value: date, name: str) -> None:
    if type(value) is not date:
        raise ValueError(f"{name} must be a calendar date")


@dataclass(frozen=True, slots=True)
class Evidence:
    """One canonical question/theme or current-affairs story/theme signal.

    Upstream must bind a stable event ID to that signal, pin the exact source
    version, and provide the earliest date that exact evidence was knowable, not
    just the date written inside the document. Never backdate a later correction.
    A single question may allocate fractional units over several themes. A
    question source_ref must be a canonical question locator; not a shared PDF ID.
    Sealed PYQ evaluation requires the explicit immutable parent_question_id.
    """

    event_id: str
    paper_id: str
    theme_id: str
    source_ref: str
    source_version: str
    kind: str
    event_date: date
    available_at: date
    units: float = 1.0
    parent_question_id: str | None = None

    def __post_init__(self) -> None:
        for name in ("event_id", "paper_id", "theme_id", "source_ref", "source_version"):
            check_id(getattr(self, name), name)
        if self.parent_question_id is not None:
            check_id(self.parent_question_id, "parent_question_id")
        if not isinstance(self.kind, str) or self.kind not in KINDS:
            raise ValueError("invalid evidence kind")
        check_date(self.event_date, "event_date")
        check_date(self.available_at, "available_at")
        if self.event_date > self.available_at:
            raise ValueError("evidence cannot be available before its event")
        if type(self.units) not in (int, float) or not 0 < self.units <= 1 or not isfinite(self.units):
            raise ValueError("evidence units must be finite and in (0, 1]")


def validate_question_allocation(events: Iterable[Evidence]) -> None:
    """Validate one canonical question/locator and at most one unit per question.

    Rank-only legacy evidence can omit the parent ID, in which case its source
    locator is its canonical ID. Backtest seals require an explicit parent ID.
    Distinct themes can share a question only with the same source locator,
    version, event date and separate theme edges; total allocated units <= 1.
    """
    parent_bindings: dict[tuple[str, str], tuple[str, str, date]] = {}
    locator_parents: dict[tuple[str, str], str] = {}
    edge_ids: set[tuple[str, str, str]] = set()
    allocations: dict[tuple[str, str], Fraction] = defaultdict(Fraction)
    for event in events:
        if event.kind != "pyq":
            continue
        parent = event.parent_question_id or event.source_ref
        key = (event.paper_id, parent)
        locator = (event.paper_id, event.source_ref)
        binding = (event.source_ref, event.source_version, event.event_date)
        if locator_parents.setdefault(locator, parent) != parent:
            raise ValueError("duplicate canonical source locator under different parents")
        if parent_bindings.setdefault(key, binding) != binding:
            raise ValueError("conflicting canonical question source binding")
        edge = (*key, event.theme_id)
        if edge in edge_ids:
            raise ValueError("duplicate question/theme event alias")
        edge_ids.add(edge)
        allocations[key] += Fraction(str(event.units))
        if allocations[key] > 1:
            raise ValueError("total fractional question units exceed one")


@dataclass(frozen=True, slots=True)
class TrendRow:
    paper_id: str
    theme_id: str
    score: float
    evidence_refs: tuple[str, ...]
    evidence_versions: tuple[tuple[str, str], ...] = ()
