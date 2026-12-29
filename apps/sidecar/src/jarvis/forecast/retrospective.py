"""Modern-taxonomy historical association only, not point-in-time forecasting.

This independent, offline diagnostic deliberately uses one modern taxonomy
and later owner-confirmed historical associations. Its held-out splits use
strictly earlier exam years, but the taxonomy and labels may themselves
postdate those exams. It must never be treated as a backtest of what could
have been known at an exam cutoff, nor as evidence of prediction accuracy.

Inputs are trusted internal archive/owner receipts, not HTTP or user-supplied
assertions of verification. The existing evidence adapter validates exact
slot, roster, source-version and taxonomy-review bindings. No source performs
IO, publishes question text, incorporates current affairs, or writes flags.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import date

from .backtest import MAX_AUDITS, ExamAudit
from .contracts import Evidence, check_date
from .evidence_adapter import (
    ExamSnapshot,
    PaperScope,
    Provenance,
    TaxonomySnapshot,
    YearCoverage,
    adapt_history,
)
from .scoring import _rank_eligible

_CLASSIFICATION = "retrospective_descriptive_association"
_LIMITATIONS = (
    "modern_taxonomy_not_point_in_time",
    "taxonomy_and_reviews_may_postdate_exam",
    "not_forecast_accuracy",
    "no_current_affairs",
    "no_calibrated_probability",
)


@dataclass(frozen=True, slots=True)
class AssociationOverlap:
    """Raw descriptive overlap counts on a fixed roster; no probability or score."""

    method: str
    selected_theme_ids: tuple[str, ...]
    ranked_count: int
    overlap_count: int
    selection_denominator: int
    target_theme_count: int


@dataclass(frozen=True, slots=True)
class AssociationFold:
    year: int
    training_years: tuple[int, ...]
    training_question_count: int
    training_tagged_question_count: int
    training_event_count: int
    target_question_count: int
    target_tagged_question_count: int
    target_theme_count: int
    training_manifests: tuple[tuple[int, str], ...]
    target_manifest: str
    methods: tuple[AssociationOverlap, ...]


@dataclass(frozen=True, slots=True)
class AssociationSkip:
    year: int
    reason: str


@dataclass(frozen=True, slots=True)
class RetrospectiveReport:
    classification: str
    provenance: Provenance
    scope: PaperScope
    years: tuple[int, int]
    snapshot_date: date
    taxonomy: TaxonomySnapshot
    roster_theme_count: int
    current_affairs_used: bool
    limitations: tuple[str, ...]
    coverage: tuple[YearCoverage, ...]
    issues: tuple[str, ...]
    folds: tuple[AssociationFold, ...]
    skipped: tuple[AssociationSkip, ...]

    @property
    def evaluated_fold_count(self) -> int:
        return len(self.folds)


def _freeze_at(
    scope: PaperScope, years: tuple[int, int], exams: tuple[ExamSnapshot, ...], snapshot_date: date,
) -> tuple[tuple[ExamSnapshot, ...], tuple[str, ...]]:
    """Exclude unavailable bytes or review receipts at this modern analysis freeze.

    A calendar date cannot establish that an item was available at an earlier
    time on that same date, so equality is excluded. This modern date gate is
    separate from the earlier-exam split and does not backdate the labels.
    """
    if (
        not isinstance(years, tuple) or len(years) != 2
        or any(type(y) is not int or not 1900 <= y <= 9999 for y in years)
        or not 0 <= years[1] - years[0] < MAX_AUDITS
    ):
        raise ValueError("invalid requested year range")
    if not isinstance(exams, tuple) or len(exams) > MAX_AUDITS:
        raise ValueError("bounded immutable exam snapshots required")
    seen_years: set[int] = set()
    archive_refs: set[str] = set()
    archive_shas: set[str] = set()
    available: list[ExamSnapshot] = []
    issues: list[str] = []
    for exam in exams:
        if not isinstance(exam, ExamSnapshot) or exam.scope != scope:
            raise ValueError("paper scope mismatch")
        year = exam.exam_date.year
        if year in seen_years or not years[0] <= year <= years[1]:
            raise ValueError("duplicate or out-of-range exam")
        seen_years.add(year)
        if exam.source.archived_on >= snapshot_date:
            issues.append(f"{year}:source_not_available_at_snapshot")
            continue
        if exam.source.ref in archive_refs or exam.source.sha256 in archive_shas:
            raise ValueError("exact booklet archive reused across different exams")
        archive_refs.add(exam.source.ref)
        archive_shas.add(exam.source.sha256)
        receipt = exam.roster_receipt
        if receipt is None or receipt.version.archived_on >= snapshot_date:
            # Do not expose an independent-looking denominator or locator
            # set whose roster archive was unavailable at this freeze.
            if receipt is not None:
                issues.append(f"{year}:roster_not_available_at_snapshot")
            available.append(replace(exam, roster_receipt=None, expected_count=None, roster=(), questions=()))
            continue
        rows = tuple(
            replace(row, state="unknown", themes=(), review=None)
            if row.review is not None and row.review.version.archived_on >= snapshot_date
            else row
            for row in exam.questions
        )
        available.append(replace(exam, questions=rows))
    return tuple(available), tuple(sorted(issues))


def _coverage_only(coverage: YearCoverage) -> YearCoverage:
    # Without an independently bound roster even apparently reviewed rows
    # have no audited population. Use unknown denominators, not structural
    # candidates as verified counts.
    if any(
        issue in {"unknown_expected_count", "missing_roster_receipt", "roster_receipt_mismatch"}
        for issue in coverage.issues
    ):
        return replace(coverage, expected=None, tagged=0, untagged=0, unprocessed=0, unknown=None)
    return coverage


def _manifest(audit: ExamAudit) -> str:
    manifest = audit.manifest_sha256
    if manifest is None:
        raise ValueError("independent complete audit manifest required")
    return manifest


def _method_overlap(
    method: str, ranked: tuple[str, ...], target_themes: frozenset[str], k: int,
) -> AssociationOverlap:
    selected = ranked[:k]
    return AssociationOverlap(
        method, selected, len(ranked), len(target_themes.intersection(selected)), k, len(target_themes),
    )


def _fold(
    year: int, audit: ExamAudit, prior: tuple[ExamAudit, ...], coverage: dict[int, YearCoverage], k: int,
) -> AssociationFold | None:
    events: tuple[Evidence, ...] = tuple(event for history in prior for event in history.sealed_events)
    if not events:
        return None
    # All these labels belong to the exact modern owner-reviewed snapshot.
    # Only prior exam YEARS qualify as features. We bypass as-of forecast
    # filtering intentionally here; never change/pretend their availability.
    if any(event.kind != "pyq" or event.event_date >= audit.exam_date for event in events):
        raise ValueError("retrospective feature window is not strictly previous-exam evidence")
    recurrence: dict[str, set[int]] = defaultdict(set)
    for event in events:
        recurrence[event.theme_id].add(event.event_date.year)
    recurrent = tuple(sorted(recurrence, key=lambda theme: (-len(recurrence[theme]), theme)))
    frequency = tuple(row.theme_id for row in _rank_eligible(events, audit.exam_date, "frequency"))
    recency = tuple(row.theme_id for row in _rank_eligible(events, audit.exam_date, "recency"))
    target = audit.observed_theme_ids
    return AssociationFold(
        year,
        tuple(x.year for x in prior),
        sum(x.expected_question_count or 0 for x in prior),
        sum(coverage[x.year].tagged for x in prior),
        len(events),
        audit.expected_question_count or 0,
        coverage[year].tagged,
        len(target),
        tuple((x.year, _manifest(x)) for x in prior),
        _manifest(audit),
        (
            _method_overlap("recurrence", recurrent, target, k),
            _method_overlap("frequency", frequency, target, k),
            _method_overlap("recency", recency, target, k),
        ),
    )


def retrospective_associations(
    scope: PaperScope,
    years: tuple[int, int],
    taxonomy: TaxonomySnapshot,
    exams: tuple[ExamSnapshot, ...],
    *,
    snapshot_date: date,
    provenance: Provenance,
    k: int = 5,
    min_history_years: int = 2,
) -> RetrospectiveReport:
    """Fixed-taxonomy descriptive overlap across previous exam years.

    Every requested year must be independently sealed, with all expected
    canonical questions owner-reviewed including explicit untagged items.
    Gaps, aliases, revisions and unknown/unprocessed rows block the whole
    comparison, never count as misses. A smaller candidate list does not
    reduce the top-k denominator. Recurrence counts distinct prior exam
    years, frequency sums the sealed fractional question weights, and
    recency decays those weights with elapsed exam dates; compare counts only
    within the same fold. No news input, no calibration and no forecast score.

    Synthetic fixtures must retain synthetic provenance. Real snapshots are
    admissible only after upstream trusted source and owner receipt resolution;
    the currently unreviewed structural OCR corpus cannot satisfy this gate.
    """
    if not isinstance(scope, PaperScope) or not isinstance(taxonomy, TaxonomySnapshot):
        raise ValueError("invalid paper or taxonomy snapshot")
    check_date(snapshot_date, "snapshot_date")
    if taxonomy.version.archived_on >= snapshot_date:
        raise ValueError("analysis snapshot must follow exact taxonomy archive capture")
    if provenance not in ("synthetic_fixture", "owner_reviewed_snapshot"):
        raise ValueError("explicit provenance classification required")
    if type(k) is not int or not 1 <= k <= len(taxonomy.theme_ids):
        raise ValueError("k must fit fixed taxonomy")
    if type(min_history_years) is not int or not 1 <= min_history_years <= MAX_AUDITS:
        raise ValueError("invalid minimum historical training years")
    available, temporal_issues = _freeze_at(scope, years, exams, snapshot_date)
    history = adapt_history(scope, years, taxonomy, available, provenance=provenance)
    coverage = tuple(_coverage_only(row) for row in history.coverage)
    issues = (
        *temporal_issues,
        # Deliberately do not waive any other point-in-time integrity gate;
        # this one is informational because the task is modern retrospective.
        *(issue for issue in history.issues if issue != "taxonomy_not_available_at_earliest_cutoff"),
        *(f"{entry.year}:{issue}" for entry in coverage for issue in entry.issues),
    )
    folds: list[AssociationFold] = []
    skipped: list[AssociationSkip] = []
    if not issues:
        by_year = {audit.year: audit for audit in history.audits}
        by_coverage = {entry.year: entry for entry in coverage}
        if set(by_year) != set(range(years[0], years[1] + 1)):
            issues = ("incomplete_audit_window",)
        else:
            for year in range(years[0], years[1] + 1):
                prior = tuple(by_year[y] for y in range(years[0], year))
                if len(prior) < min_history_years:
                    skipped.append(AssociationSkip(year, "insufficient_history"))
                    continue
                fold = _fold(year, by_year[year], prior, by_coverage, k)
                if fold is None:
                    skipped.append(AssociationSkip(year, "no_supported_prior_themes"))
                else:
                    folds.append(fold)
            if not folds:
                issues = ("no_evaluable_fold",)
    limitations = _LIMITATIONS
    if provenance == "synthetic_fixture":
        limitations = (*limitations, "synthetic_fixture_not_empirical_evidence")
    return RetrospectiveReport(
        _CLASSIFICATION, provenance, scope, years, snapshot_date, taxonomy, len(taxonomy.theme_ids),
        False, limitations, coverage, tuple(sorted(set(issues))), tuple(folds), tuple(skipped),
    )
