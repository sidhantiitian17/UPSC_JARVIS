"""Source-only prospective control contracts; not a live forecast or authority.

No-signal ranking depends only on the pre-registered seed, paper, cutoff and
frozen theme roster. The score is an auxiliary held-out diagnostic, not a
prediction probability. A trusted archive and clock MUST be wired by the app
before a candidate seal can establish any real-world provenance.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from fractions import Fraction
from typing import Literal, Protocol

from .backtest import BacktestReport, ExamAudit
from .blueprints import PAPER_IDS
from .contracts import check_date, check_id
from .scoring import _check_scope

_SHA = re.compile(r"[0-9a-f]{64}")


def _sha(value: object) -> bool:
    return isinstance(value, str) and _SHA.fullmatch(value) is not None


def _digest(*fields: object) -> str:
    return hashlib.sha256(json.dumps(fields, separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()


@dataclass(frozen=True, slots=True)
class NoSignalPlan:
    paper_id: str
    cutoff: date
    roster: tuple[str, ...]
    k: int
    preregistered_seed_sha256: str
    selected: tuple[str, ...]
    plan_sha256: str


def build_no_signal(
    paper_id: str, cutoff: date, theme_ids: Iterable[str], k: int, preregistered_seed_sha256: str,
) -> NoSignalPlan:
    """Select k themes without historical labels, features, or future truth."""
    roster = tuple(sorted(_check_scope(paper_id, cutoff, theme_ids)))
    if type(k) is not int or not 1 <= k <= len(roster) or not _sha(preregistered_seed_sha256):
        raise ValueError("invalid no-signal control scope")
    selected = tuple(sorted(roster, key=lambda theme: (
        _digest("no-signal-v1", preregistered_seed_sha256, paper_id, cutoff.isoformat(), theme),
        theme,
    ))[:k])
    return NoSignalPlan(paper_id, cutoff, roster, k, preregistered_seed_sha256, selected, _digest(
        "no-signal-plan-v1", paper_id, cutoff.isoformat(), roster, k, preregistered_seed_sha256, selected,
    ))


@dataclass(frozen=True, slots=True)
class NoSignalScore:
    hits: int
    precision_at_k: Fraction
    recall_at_k: Fraction | None
    expected_hits: Fraction
    plan_sha256: str


def score_no_signal(
    plan: NoSignalPlan, report: BacktestReport, target: ExamAudit,
) -> NoSignalScore | None:
    """Score only a previously evaluated exact fold; absent/held audit abstains.

    The caller supplies the same dated roster used by the original backtest;
    its archive authority is external to this diagnostic. A seed chosen after
    seeing labels cannot be deemed prospective.
    """
    if (
        not isinstance(plan, NoSignalPlan) or not isinstance(report, BacktestReport)
        or not isinstance(target, ExamAudit)
    ):
        return None
    try:
        if plan != build_no_signal(
            plan.paper_id, plan.cutoff, plan.roster, plan.k, plan.preregistered_seed_sha256,
        ):
            return None
    except ValueError:
        return None
    if (
        target.issue is not None or target.manifest_sha256 is None
        or report.paper_id != plan.paper_id or target.paper_id != plan.paper_id
        or report.k != plan.k or report.roster_count != len(plan.roster)
        or target.cutoff != plan.cutoff or not target.observed_theme_ids <= set(plan.roster)
    ):
        return None
    folds = tuple(f for f in report.folds if f.year == target.year)
    if len(folds) != 1:
        return None
    fold = folds[0]
    if (
        fold.cutoff != plan.cutoff or fold.target_source_ref != target.source_ref
        or fold.target_source_version != target.source_version
        or fold.target_manifest_sha256 != target.manifest_sha256
        or fold.observed_theme_count != len(target.observed_theme_ids)
        or any(not set(m.predicted_theme_ids) <= set(plan.roster) for m in fold.methods)
    ):
        return None
    hits = len(target.observed_theme_ids.intersection(plan.selected))
    count = len(target.observed_theme_ids)
    return NoSignalScore(
        hits, Fraction(hits, plan.k), Fraction(hits, count) if count else None,
        Fraction(plan.k * count, len(plan.roster)), plan.plan_sha256,
    )


@dataclass(frozen=True, slots=True)
class ExamDatePin:
    target_year: int
    first_exam_date: date
    available_on: date
    official_bytes_sha256: str
    verified_capture_receipt_sha256: str
    source_ref: str


class ExamDateAuthority(Protocol):
    """Trusted adapter must prove exact official date and earliest exam event.

    A dataclass or digest alone is NOT authentication and no HTTP caller may
    provide this adapter. No production implementation is supplied here.
    """

    def resolve_verified_first_exam(self, year: int) -> ExamDatePin | None: ...


@dataclass(frozen=True, slots=True)
class PaperSeal:
    paper_id: str
    cutoff: date
    evidence_available_through: date
    roster_sha256: str
    evidence_sha256: str
    forecast_sha256: str
    control_sha256: str


@dataclass(frozen=True, slots=True)
class ProspectiveSeal:
    status: Literal["candidate_seal", "abstained"]
    cutoff: date | None = None
    seal_sha256: str | None = None
    covered_papers: int = 0


def seal_prospective(
    target_year: int, authority: ExamDateAuthority, clock: Callable[[], date],
    papers: tuple[PaperSeal, ...], preregistered_seed_sha256: str, algorithm_sha256: str,
) -> ProspectiveSeal:
    """Freeze all 11 paper slots at the exact first official exam date minus 30 days.

    No retrospective or late sealing. Dated inputs must precede cutoff, same
    day is excluded. Paper roster digests bind selected optional/language
    scopes; this covers 11 slots, not every optional subject. The resulting
    digest binds supplied metadata only, not a provenance signature.
    """
    abstained = ProspectiveSeal("abstained")
    if (
        type(target_year) is not int or not 2016 <= target_year <= 2100
        or not all(map(_sha, (preregistered_seed_sha256, algorithm_sha256)))
    ):
        return abstained
    try:
        pin = authority.resolve_verified_first_exam(target_year)
        if not isinstance(pin, ExamDatePin) or pin.target_year != target_year:
            return abstained
        check_date(pin.first_exam_date, "first exam")
        check_date(pin.available_on, "date evidence availability")
        check_id(pin.source_ref, "official date source ref")
        if pin.first_exam_date.year != target_year or not all(map(_sha, (
            pin.official_bytes_sha256, pin.verified_capture_receipt_sha256,
        ))):
            return abstained
        cutoff = pin.first_exam_date - timedelta(days=30)
        current = clock()
        check_date(current, "trusted current date")
        if pin.available_on >= cutoff or current != cutoff:
            return abstained
        if type(papers) is not tuple or len(papers) != len(PAPER_IDS):
            return abstained
        if any(not isinstance(p, PaperSeal) for p in papers) or {p.paper_id for p in papers} != PAPER_IDS:
            return abstained
        rows = []
        for p in sorted(papers, key=lambda p: p.paper_id):
            check_date(p.cutoff, "paper cutoff")
            check_date(p.evidence_available_through, "paper evidence availability")
            pins = (p.roster_sha256, p.evidence_sha256, p.forecast_sha256, p.control_sha256)
            if p.cutoff != cutoff or p.evidence_available_through >= cutoff or not all(map(_sha, pins)):
                return abstained
            rows.append((p.paper_id, p.evidence_available_through.isoformat(), *pins))
    except (AttributeError, TypeError, ValueError, OSError, OverflowError):
        return abstained
    return ProspectiveSeal("candidate_seal", cutoff, _digest(
        "prospective-t30-v1", target_year, pin.first_exam_date.isoformat(), cutoff.isoformat(),
        pin.available_on.isoformat(), pin.official_bytes_sha256, pin.verified_capture_receipt_sha256,
        pin.source_ref, preregistered_seed_sha256, algorithm_sha256, rows,
    ), len(rows))
