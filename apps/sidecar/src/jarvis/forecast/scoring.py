"""Stateless ranking with a strict as-of cutoff and explicit source receipts."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import date
from typing import Literal

from .contracts import Evidence, TrendRow, check_date, check_id, validate_question_allocation

Method = Literal["trend", "frequency", "recency"]
METHODS: tuple[Method, ...] = ("trend", "frequency", "recency")
MAX_EVIDENCE = 50_000
MAX_THEMES = 5_000


def _check_scope(paper_id: str, cutoff: date, theme_ids: Iterable[str]) -> frozenset[str]:
    check_id(paper_id, "paper_id")
    check_date(cutoff, "cutoff")
    if isinstance(theme_ids, (str, bytes)):
        raise ValueError("theme roster must contain IDs, not text")
    themes: set[str] = set()
    for theme in theme_ids:
        check_id(theme, "theme_id")
        if theme in themes or len(themes) >= MAX_THEMES:
            raise ValueError("theme roster has duplicates or is too large")
        themes.add(theme)
    if not themes:
        raise ValueError("theme roster is empty")
    return frozenset(themes)


def _eligible(
    evidence: Iterable[Evidence], *, paper_id: str, cutoff: date, theme_ids: frozenset[str]
) -> tuple[Evidence, ...]:
    found: dict[str, Evidence] = {}
    for idx, event in enumerate(evidence):
        if idx >= MAX_EVIDENCE:
            raise ValueError("evidence batch too large")
        if not isinstance(event, Evidence):
            raise ValueError("evidence items must be Evidence records")
        # Equality is deliberately excluded; date resolution can't prove that
        # something on cutoff day was known before the forecast was generated.
        if (
            event.paper_id != paper_id
            or event.event_date >= cutoff
            or event.available_at >= cutoff
        ):
            continue
        if event.event_id in found and found[event.event_id] != event:
            raise ValueError("conflicting versions of an eligible canonical event")
        found[event.event_id] = event
    canonical = tuple(found[event_id] for event_id in sorted(found))
    validate_question_allocation(canonical)
    return tuple(event for event in canonical if event.theme_id in theme_ids)


def rank(
    evidence: Iterable[Evidence],
    *,
    paper_id: str,
    cutoff: date,
    theme_ids: Iterable[str],
) -> tuple[TrendRow, ...]:
    """Rank supported themes, not probabilities or exact future questions.

    An empty tuple means no in-scope, eligible PYQ support. Nonempty results
    rank the supplied data only; they do not imply complete source coverage.
    Only historical question evidence may establish a supported theme.
    """
    scope = _check_scope(paper_id, cutoff, theme_ids)
    eligible = _eligible(evidence, paper_id=paper_id, cutoff=cutoff, theme_ids=scope)
    return _rank_eligible(eligible, cutoff, "trend")


def _rank_eligible(evidence: tuple[Evidence, ...], cutoff: date, method: Method) -> tuple[TrendRow, ...]:
    pyqs: dict[str, list[Evidence]] = defaultdict(list)
    news: dict[str, list[Evidence]] = defaultdict(list)
    for event in evidence:
        if event.kind == "pyq":
            pyqs[event.theme_id].append(event)
        elif 0 < (cutoff - event.event_date).days <= 180:
            news[event.theme_id].append(event)
    rows: list[TrendRow] = []
    for theme_id, events in pyqs.items():
        annual: dict[int, float] = defaultdict(float)
        for event in events:
            annual[event.event_date.year] += event.units
        frequency = sum(annual.values())
        recency = sum(e.units * 2 ** (-(cutoff - e.event_date).days / 730.5) for e in events)
        refs = list(events)
        if method == "frequency":
            score = frequency
        elif method == "recency":
            score = recency
        else:
            # Recurrence rewards independent exam years, with diminishing
            # returns inside a single year's paper. Recent clusters modestly
            # boost an established theme without treating coverage gaps as zeros.
            recurrence = sum(min(units, 3.0) ** 0.5 for units in annual.values())
            near = [v for y, v in annual.items() if 0 <= cutoff.year - y <= 3]
            older = [v for y, v in annual.items() if cutoff.year - y > 3]
            shift = 0.0
            if len(near) >= 2 and len(older) >= 2:
                shift = min(1.0, max(0.0, sum(near) / len(near) - sum(older) / len(older)))
            # One strongest story per theme per day, at most four days and .8
            # aggregate points, even if upstream duplicated a news burst.
            by_day: dict[date, Evidence] = {}
            for event in sorted(news[theme_id], key=lambda x: (-x.units, x.event_id)):
                by_day.setdefault(event.event_date, event)
            stories = sorted(by_day.values(), key=lambda x: (-x.event_date.toordinal(), x.event_id))[:4]
            boost = sum(0.2 * e.units * 2 ** (-(cutoff - e.event_date).days / 90.0) for e in stories)
            score = 0.55 * recurrence + 0.45 * recency + 0.15 * shift + boost
            refs.extend(stories)
        pins = tuple(sorted({(e.source_ref, e.source_version) for e in refs}))
        rows.append(TrendRow(events[0].paper_id, theme_id, score, tuple(sorted({r for r, _ in pins})), pins))
    return tuple(sorted(rows, key=lambda row: (-row.score, row.theme_id)))
