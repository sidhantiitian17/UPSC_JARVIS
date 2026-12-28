"""Chronological, point-in-time backtest; diagnostics do not publish probabilities."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from itertools import islice

from .contracts import Evidence, TrendRow, check_date, check_id, validate_question_allocation
from .scoring import MAX_EVIDENCE, METHODS, Method, _check_scope, _eligible, _rank_eligible

MAX_AUDITS = 150
CALIBRATION_BANDS = 4


@dataclass(frozen=True, slots=True)
class QuestionSeal:
    """Exact canonical question locator and its entire immutable theme-event roster.

    An untagged question is represented by an empty tuple, not omitted.
    source_ref is the question-level locator, never a whole-document ID.
    """

    question_id: str
    source_ref: str
    source_version: str
    events: tuple[Evidence, ...]

    def __post_init__(self) -> None:
        for name in ("question_id", "source_ref", "source_version"):
            check_id(getattr(self, name), name)
        if not isinstance(self.events, tuple) or len(self.events) > MAX_EVIDENCE:
            raise ValueError("question seal requires a bounded immutable event tuple")
        seen: set[str] = set()
        for event in self.events:
            if (
                not isinstance(event, Evidence)
                or event.kind != "pyq"
                or event.parent_question_id != self.question_id
                or event.source_ref != self.source_ref
                or event.source_version != self.source_version
            ):
                raise ValueError("event does not match canonical question seal")
            if event.event_id in seen:
                raise ValueError("duplicate sealed event ID")
            seen.add(event.event_id)
        validate_question_allocation(self.events)


@dataclass(frozen=True, slots=True)
class ExamAudit:
    """Offline historical ground truth, never the features of its own fold.

    `complete` is an upstream assertion for the defined ontology/paper scope:
    a source-version-pinned audit checked all expected questions, including
    untagged questions. The upstream independently known expected question
    count and the exact canonical question/event roster must both be present.
    An incomplete, unsealed or absent audit is not a negative label. The
    manifest digest is reproducible, not an authenticity or owner signature.
    """

    paper_id: str
    year: int
    cutoff: date
    exam_date: date
    available_at: date
    observed_theme_ids: frozenset[str]
    source_ref: str
    source_version: str
    complete: bool
    questions: tuple[QuestionSeal, ...] | None = None
    expected_question_count: int | None = None

    def __post_init__(self) -> None:
        for name in ("paper_id", "source_ref", "source_version"):
            check_id(getattr(self, name), name)
        for name in ("cutoff", "exam_date", "available_at"):
            check_date(getattr(self, name), name)
        if type(self.year) is not int or self.year != self.exam_date.year or self.year < 1900:
            raise ValueError("audit year must match exam year")
        if not self.cutoff < self.exam_date <= self.available_at:
            raise ValueError("audit requires a pre-exam cutoff and post-exam labels")
        if type(self.complete) is not bool or not isinstance(self.observed_theme_ids, frozenset):
            raise ValueError("audit requires immutable theme labels and a Boolean completeness seal")
        for theme in self.observed_theme_ids:
            check_id(theme, "observed_theme_id")
        if self.expected_question_count is not None and (
            type(self.expected_question_count) is not int
            or not 1 <= self.expected_question_count <= MAX_EVIDENCE
        ):
            raise ValueError("invalid independent expected question count")
        if self.questions is None:
            return
        if not isinstance(self.questions, tuple) or len(self.questions) > MAX_EVIDENCE:
            raise ValueError("audit requires a bounded immutable question roster")
        question_ids: set[str] = set()
        locators: set[str] = set()
        event_ids: set[str] = set()
        for question in self.questions:
            if not isinstance(question, QuestionSeal):
                raise ValueError("invalid canonical question seal")
            if question.question_id in question_ids:
                raise ValueError("duplicate canonical question ID")
            if question.source_ref in locators:
                raise ValueError("duplicate canonical question locator")
            question_ids.add(question.question_id)
            locators.add(question.source_ref)
            for event in question.events:
                if (
                    event.paper_id != self.paper_id
                    or event.event_date != self.exam_date
                    or event.available_at > self.available_at
                ):
                    raise ValueError("sealed event paper, exam date or availability mismatch")
                if event.event_id in event_ids or len(event_ids) >= MAX_EVIDENCE:
                    raise ValueError("duplicate or excessive sealed event IDs")
                event_ids.add(event.event_id)

    @property
    def sealed_events(self) -> tuple[Evidence, ...]:
        return tuple(e for q in self.questions or () for e in q.events)

    @property
    def issue(self) -> str | None:
        if not self.complete:
            return "incomplete_audit"
        if self.questions is None or self.expected_question_count is None:
            return "unsealed_audit"
        if len(self.questions) != self.expected_question_count:
            return "incomplete_question_roster"
        if {e.theme_id for e in self.sealed_events} != self.observed_theme_ids:
            return "sealed_theme_mismatch"
        return None

    @property
    def manifest_sha256(self) -> str | None:
        """Canonical digest includes untagged questions, event inputs and audit cutoff."""
        if self.questions is None or self.expected_question_count is None:
            return None
        roster = [
            [
                q.question_id,
                q.source_ref,
                q.source_version,
                [
                    [
                        e.event_id, e.paper_id, e.theme_id, e.source_ref, e.source_version,
                        e.kind, e.event_date.isoformat(), e.available_at.isoformat(),
                        str(Fraction(str(e.units))), e.parent_question_id,
                    ]
                    for e in sorted(q.events, key=lambda event: event.event_id)
                ],
            ]
            for q in sorted(self.questions, key=lambda question: question.question_id)
        ]
        manifest = [
            "forecast-audit-v1",
            self.paper_id,
            self.year,
            self.cutoff.isoformat(),
            self.exam_date.isoformat(),
            self.available_at.isoformat(),
            self.source_ref,
            self.source_version,
            self.complete,
            self.expected_question_count,
            sorted(self.observed_theme_ids),
            roster,
        ]
        return hashlib.sha256(json.dumps(manifest, separators=(",", ":")).encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class MethodMetrics:
    method: Method
    predicted_theme_ids: tuple[str, ...]
    ranked_count: int
    precision_at_k: float
    recall_at_k: float | None
    enrichment_at_k: float | None
    calibration_count: int
    brier: float | None
    ece: float | None
    # Same identified population for every method in a fold; never a whole-roster
    # probability. Do not compare different folds with different populations.
    calibration_theme_ids: tuple[str, ...] = ()
    calibration_scope: str = "ranked_subset"


@dataclass(frozen=True, slots=True)
class Fold:
    year: int
    cutoff: date
    training_years: tuple[int, ...]
    target_source_ref: str
    target_source_version: str
    observed_theme_count: int
    methods: tuple[MethodMetrics, ...]
    training_audits: tuple[tuple[int, str, str], ...] = ()
    target_manifest_sha256: str | None = None
    training_manifest_sha256: tuple[tuple[int, str | None], ...] = ()
    target_question_count: int = 0
    training_question_count: int = 0
    training_event_count: int = 0


@dataclass(frozen=True, slots=True)
class Skip:
    year: int
    reason: str


@dataclass(frozen=True, slots=True)
class BacktestReport:
    paper_id: str
    k: int
    roster_count: int
    folds: tuple[Fold, ...]
    skipped: tuple[Skip, ...]

    @property
    def evaluated_fold_count(self) -> int:
        return len(self.folds)

    @property
    def skipped_fold_count(self) -> int:
        return len(self.skipped)


def _band(index: int, count: int) -> int:
    return index * CALIBRATION_BANDS // count


def _metrics(
    method: Method,
    rows: tuple[TrendRow, ...],
    target: frozenset[str],
    k: int,
    roster_count: int,
    historical: dict[int, tuple[int, int]],
    calibration_min_samples: int,
    common_calibration_themes: frozenset[str],
) -> MethodMetrics:
    selected = tuple(x.theme_id for x in rows[:k])
    hits = len(target.intersection(selected))
    # Penalize a short candidate list rather than silently lowering k.
    precision = hits / k
    prevalence = len(target) / roster_count
    buckets: dict[int, list[tuple[float, bool]]] = defaultdict(list)
    for index, row in enumerate(rows):
        band = _band(index, len(rows))
        positives, count = historical.get(band, (0, 0))
        if count >= calibration_min_samples and row.theme_id in common_calibration_themes:
            buckets[band].append(((positives + 1) / (count + 2), row.theme_id in target))
    samples = [pair for band in buckets.values() for pair in band]
    n = len(samples)
    brier = sum((prob - observed) ** 2 for prob, observed in samples) / n if n else None
    ece = sum(abs(sum(prob - observed for prob, observed in b)) for b in buckets.values()) / n if n else None
    return MethodMetrics(
        method,
        selected,
        len(rows),
        precision,
        hits / len(target) if target else None,
        precision / prevalence if prevalence else None,
        n,
        brier,
        ece,
        tuple(sorted(common_calibration_themes)),
    )


def _sealed_window(
    events: tuple[Evidence, ...],
    history: dict[int, ExamAudit],
    exam: ExamAudit,
    roster: frozenset[str],
) -> tuple[tuple[Evidence, ...], str | None]:
    """Match all eligible PYQ rows in historical years before ranking/scope filtering."""
    expected: dict[str, Evidence] = {}
    parent_ids: set[str] = set()
    locators: set[str] = set()
    all_event_ids: set[str] = set()
    # The truth audit cannot reuse a prior question instance or source locator
    # either. Check lineage of seals, not target labels as model features.
    for audit in (*history.values(), exam):
        for question in audit.questions or ():
            if question.question_id in parent_ids or question.source_ref in locators:
                return (), "conflicting_training_seal"
            parent_ids.add(question.question_id)
            locators.add(question.source_ref)
            for event in question.events:
                if event.event_id in all_event_ids:
                    return (), "conflicting_training_seal"
                all_event_ids.add(event.event_id)
    for historical in history.values():
        for event in historical.sealed_events:
            if event.event_id in expected:
                return (), "conflicting_training_seal"
            expected[event.event_id] = event

    actual: dict[str, Evidence] = {}
    news: list[Evidence] = []
    window_start = date(min(history), 1, 1)
    for event in events:
        if (
            event.paper_id != exam.paper_id
            or event.event_date >= exam.cutoff
            or event.available_at >= exam.cutoff
        ):
            continue
        if event.kind == "pyq":
            if event.event_date.year not in history:
                continue
            # Compare before dropping out-of-roster themes or incorrect exam
            # dates: either is an unexpected eligible historical event.
            if event.event_id in actual and actual[event.event_id] != event:
                return (), "conflicting_training_evidence"
            actual[event.event_id] = event
        elif event.event_date >= window_start:
            news.append(event)

    if any(actual[key] != expected[key] for key in actual.keys() & expected.keys()):
        return (), "training_evidence_mismatch"
    if actual.keys() - expected.keys():
        return (), "extra_training_evidence"
    if expected.keys() - actual.keys():
        return (), "partial_training_evidence"
    if not expected:
        return (), "no_supported_themes"
    try:
        # This validates cross-year canonical parent/source uniqueness and
        # fractional allocation, including duplicated current-affairs IDs.
        eligible = _eligible(
            (*actual.values(), *news),
            paper_id=exam.paper_id,
            cutoff=exam.cutoff,
            theme_ids=roster,
        )
    except ValueError:
        return (), "conflicting_training_evidence"
    return eligible, None


def run_backtest(
    evidence: Iterable[Evidence],
    exams: Iterable[ExamAudit],
    *,
    paper_id: str,
    theme_ids: Iterable[str],
    k: int = 5,
    min_history_years: int = 2,
    calibration_min_samples: int = 8,
) -> BacktestReport:
    """Score rolling chronological holdouts on an as-of frozen taxonomy.

    The caller must supply a roster available at every cutoff, not today's
    taxonomy retrofitted onto old years. Each fold uses the longest contiguous
    audited history available before its cutoff. A gap starts a new series.
    Baselines see exactly the same sealed as-of evidence window. Calibration
    (Brier/ECE) is a descriptive ranked-subset diagnostic, restricted to
    identical theme IDs with enough prior, published observations in all
    methods' rank bands. Do not compare folds with changing coverage.
    Nothing fits on the current label.
    """
    roster = _check_scope(paper_id, date.min, theme_ids)
    if type(k) is not int or not 1 <= k <= len(roster):
        raise ValueError("k must fit roster")
    if type(min_history_years) is not int or not 1 <= min_history_years <= 50:
        raise ValueError("invalid minimum history")
    if type(calibration_min_samples) is not int or calibration_min_samples < 1:
        raise ValueError("invalid calibration minimum")
    events = tuple(islice(evidence, MAX_EVIDENCE + 1))
    if len(events) > MAX_EVIDENCE or not all(isinstance(e, Evidence) for e in events):
        raise ValueError("invalid or oversized evidence batch")
    by_year: dict[int, ExamAudit] = {}
    for idx, exam in enumerate(exams):
        if idx >= MAX_AUDITS or not isinstance(exam, ExamAudit):
            raise ValueError("invalid or oversized audit batch")
        if exam.paper_id != paper_id:
            continue
        if exam.year in by_year:
            raise ValueError("duplicate audit year")
        if not exam.observed_theme_ids <= roster:
            raise ValueError("historical audit uses themes outside the frozen roster")
        by_year[exam.year] = exam
    if not by_year:
        return BacktestReport(paper_id, k, len(roster), (), ())
    if max(by_year) - min(by_year) >= MAX_AUDITS:
        raise ValueError("audit time span too large")

    folds: list[Fold] = []
    skipped: list[Skip] = []
    # Aggregate source-free calibration labels per year, method and rank band.
    # The availability date gates their use, including late-published audits.
    calibration: list[tuple[date, dict[Method, dict[int, tuple[int, int]]]]] = []
    for year in range(min(by_year), max(by_year) + 1):
        exam = by_year.get(year)
        if exam is None:
            skipped.append(Skip(year, "missing_audit"))
            continue
        if exam.issue is not None:
            skipped.append(Skip(year, exam.issue))
            continue
        history: dict[int, ExamAudit] = {}
        for prior_year in range(year - 1, min(by_year) - 1, -1):
            prior = by_year.get(prior_year)
            if prior is None or prior.issue is not None or prior.available_at >= exam.cutoff:
                break
            history[prior_year] = prior
        if len(history) < min_history_years:
            skipped.append(Skip(year, "insufficient_history"))
            continue
        window, issue = _sealed_window(events, history, exam, roster)
        if issue is not None:
            skipped.append(Skip(year, issue))
            continue
        method_results: list[MethodMetrics] = []
        this_fold: dict[Method, dict[int, tuple[int, int]]] = {}
        by_method = {method: _rank_eligible(window, exam.cutoff, method) for method in METHODS}
        historical_counts: dict[Method, dict[int, tuple[int, int]]] = {}
        eligible_themes: set[str] | None = None
        for method in METHODS:
            ranks = by_method[method]
            prior_counts: dict[int, tuple[int, int]] = {}
            for available, record in calibration:
                if available < exam.cutoff:
                    for band, (pos, count) in record[method].items():
                        old_pos, old_count = prior_counts.get(band, (0, 0))
                        prior_counts[band] = old_pos + pos, old_count + count
            historical_counts[method] = prior_counts
            supported = {
                row.theme_id
                for index, row in enumerate(ranks)
                if prior_counts.get(_band(index, len(ranks)), (0, 0))[1] >= calibration_min_samples
            }
            eligible_themes = supported if eligible_themes is None else eligible_themes & supported
        common_calibration_themes = frozenset(eligible_themes or ())
        for method in METHODS:
            ranks = by_method[method]
            method_results.append(
                _metrics(
                    method,
                    ranks,
                    exam.observed_theme_ids,
                    k,
                    len(roster),
                    historical_counts[method],
                    calibration_min_samples,
                    common_calibration_themes,
                )
            )
            counts: dict[int, tuple[int, int]] = {}
            for index, row in enumerate(ranks):
                band = _band(index, len(ranks))
                positives, count = counts.get(band, (0, 0))
                counts[band] = positives + (row.theme_id in exam.observed_theme_ids), count + 1
            this_fold[method] = counts
        folds.append(
            Fold(
                year,
                exam.cutoff,
                tuple(sorted(history)),
                exam.source_ref,
                exam.source_version,
                len(exam.observed_theme_ids),
                tuple(method_results),
                tuple((y, history[y].source_ref, history[y].source_version) for y in sorted(history)),
                exam.manifest_sha256,
                tuple((y, history[y].manifest_sha256) for y in sorted(history)),
                exam.expected_question_count or 0,
                sum(h.expected_question_count or 0 for h in history.values()),
                sum(len(h.sealed_events) for h in history.values()),
            )
        )
        calibration.append((exam.available_at, this_fold))
    return BacktestReport(paper_id, k, len(roster), tuple(folds), tuple(skipped))
