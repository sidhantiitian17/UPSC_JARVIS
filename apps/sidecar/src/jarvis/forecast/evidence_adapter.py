"""Bridge trusted, versioned local metadata to the chronological forecast core.

This module never loads a database, texts, or current summaries. The calling
sidecar must resolve the exact archived bytes and authenticated owner decisions
before constructing these snapshots. A SHA or a Boolean here is not an owner
signature; never deserialize an HTTP request into this trust boundary.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from typing import Literal

from .backtest import MAX_AUDITS, BacktestReport, ExamAudit, QuestionSeal, run_backtest
from .contracts import Evidence, check_date, check_id
from .scoring import MAX_EVIDENCE, MAX_THEMES

_PAPERS = {
    "prelims_gs1": "prelims:gs1",
    "prelims_csat": "prelims:csat",
    "mains_essay": "mains:essay",
    "mains_gs1": "mains:gs1",
    "mains_gs2": "mains:gs2",
    "mains_gs3": "mains:gs3",
    "mains_gs4": "mains:gs4",
    "mains_qualifying_english": "mains:qualifying-english",
    "mains_qualifying_language": "mains:qualifying-language",
    "mains_optional_i": "mains:optional-i",
    "mains_optional_ii": "mains:optional-ii",
}
_SHA = re.compile(r"[0-9a-f]{64}")
_SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}")
_LANG = re.compile(r"[a-z]{2,3}")
Provenance = Literal["synthetic_fixture", "owner_reviewed_snapshot"]
QuestionState = Literal["tagged", "untagged", "unprocessed", "unknown"]


def _sha(value: str) -> None:
    if not isinstance(value, str) or not _SHA.fullmatch(value):
        raise ValueError("source version requires the lowercase SHA-256 of exact archival bytes")


def _tokens(values: tuple[str, ...], *, limit: int = MAX_THEMES) -> None:
    if not isinstance(values, tuple) or len(values) > limit:
        raise ValueError("expected a bounded immutable identifier tuple")
    for value in values:
        check_id(value, "canonical identifier")
    if len(values) != len(set(values)):
        raise ValueError("duplicate canonical identifiers")


@dataclass(frozen=True, slots=True)
class PaperScope:
    """Explicit app paper ID. One bilingual booklet is one question roster."""

    app_id: str
    optional_subject: str | None = None
    language: str | None = None

    def __post_init__(self) -> None:
        if not isinstance(self.app_id, str) or self.app_id not in _PAPERS:
            raise ValueError("unknown exact app paper ID")
        if self.app_id in {"mains_optional_i", "mains_optional_ii"}:
            if not isinstance(self.optional_subject, str) or not _SLUG.fullmatch(self.optional_subject):
                raise ValueError("optional paper requires its canonical subject slug")
        elif self.optional_subject is not None:
            raise ValueError("optional subject on wrong paper")
        if self.app_id == "mains_qualifying_language":
            if (
                not isinstance(self.language, str) or not _LANG.fullmatch(self.language)
                or self.language in {"en", "eng"}
            ):
                raise ValueError("qualifying Indian language requires its exact language ID")
        elif self.language is not None:
            raise ValueError("language override on wrong paper")

    @property
    def trend_id(self) -> str:
        qualifier = self.optional_subject or self.language
        return _PAPERS[self.app_id] + (f":{qualifier}" if qualifier else "")


@dataclass(frozen=True, slots=True)
class ArchivePin:
    ref: str
    sha256: str
    capture_receipt: str
    archived_on: date

    def __post_init__(self) -> None:
        check_id(self.ref, "archive ref")
        check_id(self.capture_receipt, "independent capture receipt")
        _sha(self.sha256)
        check_date(self.archived_on, "capture date of exact version")


@dataclass(frozen=True, slots=True)
class TaxonomySnapshot:
    version: ArchivePin
    theme_ids: tuple[str, ...]

    def __post_init__(self) -> None:
        if not isinstance(self.version, ArchivePin) or not self.theme_ids:
            raise ValueError("expected a dated externally resolved taxonomy")
        _tokens(self.theme_ids)


@dataclass(frozen=True, slots=True)
class OwnerReview:
    """A trusted reader resolves this exact item/label review artifact."""

    version: ArchivePin
    source_version: str
    taxonomy_version: str
    binding_sha256: str
    verified: bool
    reviewed: bool

    def __post_init__(self) -> None:
        if not isinstance(self.version, ArchivePin):
            raise ValueError("owner review requires an exact archived version")
        _sha(self.source_version)
        _sha(self.taxonomy_version)
        _sha(self.binding_sha256)
        if type(self.verified) is not bool or type(self.reviewed) is not bool:
            raise ValueError("owner decisions must be explicit Boolean values")


@dataclass(frozen=True, slots=True)
class ExpectedQuestion:
    slot_id: str
    question_id: str
    source_ref: str
    pages: tuple[int, ...]

    def __post_init__(self) -> None:
        for value in (self.slot_id, self.question_id, self.source_ref):
            check_id(value, "question locator identifier")
        if (
            not isinstance(self.pages, tuple) or not self.pages or len(self.pages) > 64
            or any(type(p) is not int or p < 1 for p in self.pages)
            or self.pages != tuple(sorted(set(self.pages)))
        ):
            raise ValueError("exact ordered one-based PDF pages are required")


@dataclass(frozen=True, slots=True)
class QuestionSnapshot:
    slot: ExpectedQuestion
    source_version: str
    state: QuestionState
    themes: tuple[str, ...]
    review: OwnerReview | None

    def __post_init__(self) -> None:
        if not isinstance(self.slot, ExpectedQuestion):
            raise ValueError("expected canonical question locator")
        _sha(self.source_version)
        if self.state not in ("tagged", "untagged", "unprocessed", "unknown"):
            raise ValueError("unknown coverage state")
        _tokens(self.themes, limit=32)
        if (self.state == "tagged") != bool(self.themes):
            raise ValueError("only explicitly tagged questions may have theme edges")
        if self.review is not None and not isinstance(self.review, OwnerReview):
            raise ValueError("invalid owner review")


@dataclass(frozen=True, slots=True)
class RosterReceipt:
    version: ArchivePin
    binding_sha256: str

    def __post_init__(self) -> None:
        if not isinstance(self.version, ArchivePin):
            raise ValueError("roster must come from an independent versioned receipt")
        _sha(self.binding_sha256)


def _hash_metadata(domain: str, *fields: object) -> str:
    encoded = json.dumps((domain, fields), separators=(",", ":")).encode("ascii")
    return hashlib.sha256(encoded).hexdigest()


def _locator_metadata(slot: ExpectedQuestion) -> tuple[str, str, str, tuple[int, ...]]:
    return slot.slot_id, slot.question_id, slot.source_ref, slot.pages


def _source_metadata(source: ArchivePin) -> tuple[str, str, str, str]:
    return source.ref, source.sha256, source.capture_receipt, source.archived_on.isoformat()


def roster_binding(
    scope: PaperScope, exam_date: date, source: ArchivePin, expected_count: int,
    slots: tuple[ExpectedQuestion, ...],
) -> str:
    """Content binding recorded by the trusted source roster reader."""
    return _hash_metadata(
        "forecast-roster-v1", scope.trend_id, exam_date.isoformat(), _source_metadata(source),
        expected_count, sorted(_locator_metadata(slot) for slot in slots),
    )


def question_review_binding(
    scope: PaperScope, exam_date: date, source: ArchivePin, slot: ExpectedQuestion,
    state: QuestionState, themes: tuple[str, ...],
) -> str:
    """Bind one exact reviewed question, its label state and entire edge set."""
    return _hash_metadata(
        "forecast-question-review-v1", scope.trend_id, exam_date.isoformat(), _source_metadata(source),
        _locator_metadata(slot), state, sorted(themes),
    )


def story_review_binding(
    scope: PaperScope, story_id: str, event_date: date, source: ArchivePin, theme_id: str,
) -> str:
    """Bind one exact archived story and reviewed taxonomy association."""
    return _hash_metadata(
        "forecast-story-review-v1", scope.trend_id, story_id, event_date.isoformat(),
        _source_metadata(source), theme_id,
    )


@dataclass(frozen=True, slots=True)
class ExamSnapshot:
    scope: PaperScope
    exam_date: date
    cutoff: date
    source: ArchivePin
    roster_receipt: RosterReceipt | None
    expected_count: int | None
    roster: tuple[ExpectedQuestion, ...]
    questions: tuple[QuestionSnapshot, ...]

    def __post_init__(self) -> None:
        check_date(self.exam_date, "exam date")
        check_date(self.cutoff, "forecast cutoff")
        if not isinstance(self.scope, PaperScope) or not isinstance(self.source, ArchivePin):
            raise ValueError("exam requires its exact paper scope and document version")
        if not self.cutoff < self.exam_date <= self.source.archived_on or self.exam_date.year < 1900:
            raise ValueError("cutoff must precede exam and exact archive")
        if self.roster_receipt is not None and (
            not isinstance(self.roster_receipt, RosterReceipt)
            or self.roster_receipt.version.archived_on < self.source.archived_on
        ):
            raise ValueError("roster verification must bind an already archived booklet")
        if self.expected_count is not None and (
            type(self.expected_count) is not int or not 1 <= self.expected_count <= MAX_EVIDENCE
        ):
            raise ValueError("invalid independently expected total")
        for rows, row_type in ((self.roster, ExpectedQuestion), (self.questions, QuestionSnapshot)):
            if not isinstance(rows, tuple) or len(rows) > MAX_EVIDENCE:
                raise ValueError("expected a bounded immutable roster")
            if any(not isinstance(row, row_type) for row in rows):
                raise ValueError("wrong roster record type")


@dataclass(frozen=True, slots=True)
class StorySnapshot:
    scope: PaperScope
    story_id: str
    event_date: date
    theme_id: str
    captured_version: ArchivePin | None
    review: OwnerReview | None

    def __post_init__(self) -> None:
        if not isinstance(self.scope, PaperScope):
            raise ValueError("story requires exact paper scope")
        check_id(self.story_id, "canonical story ID")
        check_id(self.theme_id, "story theme ID")
        check_date(self.event_date, "story event date")
        if self.captured_version is not None and (
            not isinstance(self.captured_version, ArchivePin)
            or self.event_date > self.captured_version.archived_on
        ):
            raise ValueError("story needs an independently archived post-event version")
        if self.review is not None and not isinstance(self.review, OwnerReview):
            raise ValueError("invalid story owner review")


@dataclass(frozen=True, slots=True)
class YearCoverage:
    year: int
    expected: int | None
    tagged: int
    untagged: int
    unprocessed: int
    unknown: int | None
    issues: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class AdaptedHistory:
    scope: PaperScope
    provenance: Provenance
    taxonomy: TaxonomySnapshot
    coverage: tuple[YearCoverage, ...]
    evidence: tuple[Evidence, ...]
    audits: tuple[ExamAudit, ...]
    exams: tuple[ExamSnapshot, ...]
    admitted_stories: tuple[StorySnapshot, ...]
    ignored_stories: int
    issues: tuple[str, ...]

    @property
    def locators(self) -> tuple[ExpectedQuestion, ...]:
        return tuple(slot for exam in self.exams for slot in exam.roster)


@dataclass(frozen=True, slots=True)
class HistoricalEvaluation:
    provenance: Provenance
    issues: tuple[str, ...]
    backtest: BacktestReport | None


def _owner_bound(
    review: OwnerReview | None, source: ArchivePin, taxonomy: TaxonomySnapshot,
    binding_sha256: str,
) -> bool:
    return (
        review is not None and review.verified and review.reviewed
        and review.source_version == source.sha256 and review.taxonomy_version == taxonomy.version.sha256
        and review.binding_sha256 == binding_sha256
        and review.version.archived_on >= max(source.archived_on, taxonomy.version.archived_on)
    )


def _event_id(kind: str, paper_id: str, object_id: str, theme: str) -> str:
    # Stable immutable identity, not a signature. Versions are independently bound.
    data = json.dumps((kind, paper_id, object_id, theme), separators=(",", ":")).encode("ascii")
    return f"{kind}:{hashlib.sha256(data).hexdigest()}"


def _audit(
    exam: ExamSnapshot, taxonomy: TaxonomySnapshot,
) -> tuple[YearCoverage, ExamAudit | None]:
    slots = {item.slot_id: item for item in exam.roster}
    observed = {item.slot.slot_id: item for item in exam.questions}
    if len(slots) != len(exam.roster) or len(observed) != len(exam.questions) or observed.keys() - slots:
        raise ValueError("duplicate or out-of-roster question record")
    if len({item.question_id for item in exam.roster}) != len(slots) or len(
        {item.source_ref for item in exam.roster}
    ) != len(slots):
        raise ValueError("duplicate canonical question ID or locator")
    if exam.expected_count is not None and len(slots) > exam.expected_count:
        raise ValueError("roster exceeds independently expected count")

    issues = []
    if exam.expected_count is None:
        issues.append("unknown_expected_count")
    elif len(slots) != exam.expected_count:
        issues.append("incomplete_roster")
    if exam.roster_receipt is None:
        issues.append("missing_roster_receipt")
    elif exam.expected_count is not None and exam.roster_receipt.binding_sha256 != roster_binding(
        exam.scope, exam.exam_date, exam.source, exam.expected_count, exam.roster,
    ):
        issues.append("roster_receipt_mismatch")

    themes = frozenset(taxonomy.theme_ids)
    counts: Counter[str] = Counter()
    seals: list[QuestionSeal] = []
    ready_at = exam.roster_receipt.version.archived_on if exam.roster_receipt else exam.source.archived_on
    event_count = 0
    for key, slot in sorted(slots.items()):
        row = observed.get(key)
        if row is None or row.slot != slot or row.source_version != exam.source.sha256:
            counts["unknown"] += 1
            continue
        if row.state in ("unprocessed", "unknown"):
            counts[row.state] += 1
            continue
        review = row.review
        binding = question_review_binding(
            exam.scope, exam.exam_date, exam.source, slot, row.state, row.themes,
        )
        if not _owner_bound(review, exam.source, taxonomy, binding) or not set(row.themes) <= themes:
            counts["unknown"] += 1
            continue
        assert review is not None
        reviewed_on = review.version.archived_on
        counts[row.state] += 1
        ready_at = max(ready_at, reviewed_on)
        # Dyadic split avoids representation-dependent totals above one.
        units = 1 / (1 << (max(1, len(row.themes)) - 1).bit_length())
        event_count += len(row.themes)
        if event_count > MAX_EVIDENCE:
            raise ValueError("sealed exam is too large")
        events = tuple(
            Evidence(
                _event_id("pyq", exam.scope.trend_id, slot.question_id, theme),
                exam.scope.trend_id, theme, slot.source_ref, exam.source.sha256, "pyq",
                exam.exam_date, reviewed_on, units, slot.question_id,
            )
            for theme in sorted(row.themes)
        )
        seals.append(QuestionSeal(slot.question_id, slot.source_ref, exam.source.sha256, events))

    unknown = counts["unknown"] + (exam.expected_count or len(slots)) - len(slots)
    if unknown or counts["unprocessed"]:
        issues.append("unresolved_question_slots")
    coverage = YearCoverage(
        exam.exam_date.year, exam.expected_count, counts["tagged"], counts["untagged"],
        counts["unprocessed"], unknown if exam.expected_count is not None or slots else None, tuple(issues),
    )
    if issues:
        return coverage, None
    return coverage, ExamAudit(
        exam.scope.trend_id, exam.exam_date.year, exam.cutoff, exam.exam_date, ready_at,
        frozenset(event.theme_id for seal in seals for event in seal.events),
        exam.source.ref, exam.source.sha256, True, tuple(seals), exam.expected_count,
    )


def adapt_history(
    scope: PaperScope,
    years: tuple[int, int],
    taxonomy: TaxonomySnapshot,
    exams: tuple[ExamSnapshot, ...],
    *,
    provenance: Provenance,
    stories: tuple[StorySnapshot, ...] = (),
) -> AdaptedHistory:
    """Bind a fixed requested calendar range of already resolved local receipts."""
    if not isinstance(scope, PaperScope) or not isinstance(taxonomy, TaxonomySnapshot):
        raise ValueError("invalid paper or taxonomy snapshot")
    if provenance not in ("synthetic_fixture", "owner_reviewed_snapshot"):
        raise ValueError("explicit provenance classification is required")
    if (
        not isinstance(years, tuple) or len(years) != 2
        or any(type(y) is not int or not 1900 <= y <= 9999 for y in years)
        or not 0 <= years[1] - years[0] < MAX_AUDITS
    ):
        raise ValueError("invalid requested year range")
    if not isinstance(exams, tuple) or len(exams) > MAX_AUDITS:
        raise ValueError("bounded immutable exam snapshots required")
    if not isinstance(stories, tuple) or len(stories) > MAX_EVIDENCE:
        raise ValueError("bounded immutable story snapshots required")
    by_year: dict[int, ExamSnapshot] = {}
    ids: set[str] = set()
    locators: set[str] = set()
    remaining_slots = MAX_EVIDENCE
    for exam in exams:
        if not isinstance(exam, ExamSnapshot) or exam.scope != scope:
            raise ValueError("paper scope mismatch")
        year = exam.exam_date.year
        if year in by_year or not years[0] <= year <= years[1]:
            raise ValueError("duplicate or out-of-range exam")
        by_year[year] = exam
        remaining_slots -= len(exam.roster)
        if remaining_slots < 0:
            raise ValueError("historical roster is too large")
        for slot in exam.roster:
            if slot.question_id in ids or slot.source_ref in locators:
                raise ValueError("question ID or locator reuse across history")
            ids.add(slot.question_id)
            locators.add(slot.source_ref)

    auds: list[ExamAudit] = []
    coverage: list[YearCoverage] = []
    evidence: list[Evidence] = []
    for year in range(years[0], years[1] + 1):
        if year not in by_year:
            coverage.append(YearCoverage(year, None, 0, 0, 0, None, ("missing_exam",)))
            continue
        entry, audit = _audit(by_year[year], taxonomy)
        coverage.append(entry)
        if audit is not None:
            auds.append(audit)
            events = audit.sealed_events
            if len(evidence) + len(events) > MAX_EVIDENCE:
                raise ValueError("historical evidence is too large")
            evidence.extend(events)

    admitted: list[StorySnapshot] = []
    story_ids: set[str] = set()
    story_refs: set[str] = set()
    known_themes = frozenset(taxonomy.theme_ids)
    for story in stories:
        if not isinstance(story, StorySnapshot) or story.scope != scope:
            raise ValueError("story scope mismatch")
        archive, review = story.captured_version, story.review
        if archive is None or story.theme_id not in known_themes:
            continue
        binding = story_review_binding(scope, story.story_id, story.event_date, archive, story.theme_id)
        if not _owner_bound(review, archive, taxonomy, binding):
            continue
        assert review is not None
        if story.story_id in story_ids or archive.ref in story_refs:
            raise ValueError("duplicate canonical story or archive locator")
        story_ids.add(story.story_id)
        story_refs.add(archive.ref)
        if len(evidence) >= MAX_EVIDENCE:
            raise ValueError("historical evidence is too large")
        evidence.append(Evidence(
            _event_id("current_affairs", scope.trend_id, story.story_id, story.theme_id),
            scope.trend_id, story.theme_id, archive.ref, archive.sha256, "current_affairs",
            story.event_date, review.version.archived_on,
        ))
        admitted.append(story)

    issues = ()
    if by_year and taxonomy.version.archived_on >= min(exam.cutoff for exam in by_year.values()):
        issues = ("taxonomy_not_available_at_earliest_cutoff",)
    return AdaptedHistory(
        scope, provenance, taxonomy, tuple(coverage), tuple(evidence), tuple(auds),
        tuple(by_year[year] for year in sorted(by_year)), tuple(admitted),
        len(stories) - len(admitted), issues,
    )


def evaluate_history(
    history: AdaptedHistory, *, k: int = 5, min_history_years: int = 2,
) -> HistoricalEvaluation:
    """Do not run a partial coverage window as a validated real backtest."""
    issues = (*history.issues, *(
        f"{entry.year}:{issue}" for entry in history.coverage for issue in entry.issues
    ))
    if issues:
        return HistoricalEvaluation(history.provenance, issues, None)
    result = run_backtest(
        history.evidence, history.audits, paper_id=history.scope.trend_id,
        theme_ids=history.taxonomy.theme_ids, k=k, min_history_years=min_history_years,
    )
    issues = () if result.evaluated_fold_count else ("no_evaluable_fold",)
    return HistoricalEvaluation(history.provenance, issues, result)
