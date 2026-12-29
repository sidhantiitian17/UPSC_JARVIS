"""Read-only forecast preview. No HTTP input is accepted as evidence or authority."""
from __future__ import annotations

import json
import sqlite3
from dataclasses import replace
from datetime import date
from fractions import Fraction
from typing import Literal, NotRequired

from typing_extensions import TypedDict

from jarvis.forecast.blueprints import PAPER_IDS, PaperSpec, official_prelims_spec
from jarvis.forecast.evidence_adapter import (
    AdaptedHistory,
    PaperScope,
    adapt_history,
    evaluate_history,
    roster_binding,
)
from jarvis.forecast.paper import assemble
from jarvis.forecast.scoring import rank

# Keep UI IDs separate from explicitly qualified history IDs. Never infer aliases.
UI_PAPER_IDS = {
    "prelims_gs1": "prelims:gs1",
    "prelims_csat": "prelims:csat",
    "mains_essay": "mains:essay",
    "mains_gs1": "mains:gs1",
    "mains_gs2": "mains:gs2",
    "mains_gs3": "mains:gs3",
    "mains_gs4": "mains:gs4",
    "mains_qualifying_english": "mains:english",
    "mains_qualifying_language": "mains:language",
    "mains_optional_i": "mains:optional1",
    "mains_optional_ii": "mains:optional2",
}
PROFILE_SELECTION_KEY = "forecast_scope_selection_v1"
QUALIFIED = frozenset(("mains_optional_i", "mains_optional_ii", "mains_qualifying_language"))

SourceKind = Literal["pyq", "ncert", "standardBook", "currentAffairs"]
Abstention = Literal["sourceGap", "notEvaluated", "noEligibleThemes", "insufficientHistory"]
Trust = Literal["unavailable", "synthetic_fixture", "owner_reviewed_snapshot"]


class ScopeView(TypedDict):
    id: str
    subject: NotRequired[str]
    selectionRequired: bool


class CoverageView(TypedDict):
    kind: SourceKind
    status: Literal["audited", "partial", "unprocessed", "unknown"]
    examined: int
    expected: int | None


class CitationView(TypedDict):
    id: str
    kind: SourceKind
    title: str
    locator: str
    sourceVersion: str
    availableOn: str


class TopicView(TypedDict):
    id: str
    title: str
    signals: list[Literal["recurrence", "recentShift", "currentAffairsLink", "staticLink"]]
    evidence: list[CitationView]


class AbstainedView(TypedDict):
    status: Literal["abstained"]
    reason: Abstention


class CandidateView(TypedDict):
    status: Literal["candidate"]
    topics: list[TopicView]


class CountsView(TypedDict):
    matched: int
    returned: int


class FoldView(TypedDict):
    year: int
    referenceCount: int
    forecast: CountsView
    frequency: CountsView
    recency: CountsView


class SkippedView(TypedDict):
    year: int
    reason: Abstention


class BacktestView(TypedDict):
    status: Literal["evaluated"]
    k: int
    folds: list[FoldView]
    skipped: list[SkippedView]


class SectionView(TypedDict):
    id: str
    title: str
    present: int
    attempt: int
    maxAttempt: int
    available: int
    marksPerQuestion: str
    wrongMarkFraction: str
    wordLimit: NotRequired[int]
    wordMin: NotRequired[int]


class PaperView(TypedDict):
    paperId: str
    subject: NotRequired[str]
    durationMinutes: NotRequired[int]
    blueprint: Literal["repositoryTemplate", "fixture", "unsupported"]
    sections: list[SectionView]
    totalAttempts: int
    totalMarks: str
    variety: dict[Literal["status"], Literal["notChecked"]]
    scoreable: Literal[False]
    groundingVerified: Literal[False]


class ForecastPreviewOut(TypedDict):
    scope: ScopeView
    targetYear: int
    cutoff: str
    sourceTrust: Trust
    coverage: list[CoverageView]
    leads: CandidateView | AbstainedView
    backtest: BacktestView | AbstainedView
    paper: NotRequired[PaperView]


def _selection_record(pairs: list[tuple[str, object]]) -> dict[str, object]:
    record = dict(pairs)
    if len(record) != len(pairs):
        raise ValueError("ambiguous scope record")
    return record


def local_scope(conn: sqlite3.Connection, profile: str, paper: str) -> PaperScope | None:
    """Read the exact future owner-controlled scope record, if present.

    No writer is provided by this preview. Existing free-form DAF text, language
    preference for the renderer, and syllabus defaults are NOT exam selections.
    A missing/malformed/foreign record intentionally abstains.
    """
    if paper not in PAPER_IDS:
        raise ValueError("unknown paper")
    if paper not in QUALIFIED:
        return PaperScope(paper)
    row = conn.execute("select value_json from setting where key=?", (PROFILE_SELECTION_KEY,)).fetchone()
    if row is None or not isinstance(row[0], str) or len(row[0]) > 2048:
        return None
    try:
        record = json.loads(row[0], object_pairs_hook=_selection_record)
        if (
            not isinstance(record, dict)
            or record.keys() - {"profile", "optional_subject", "qualifying_language"}
            or record.get("profile") != profile
        ):
            return None
        # The app has local paper formats for Hindi and Sociology. Until
        # a selection registry exists, never echo arbitrary setting values.
        if paper == "mains_qualifying_language":
            return PaperScope(paper, language="hi") if record.get("qualifying_language") == "hi" else None
        if record.get("optional_subject") == "sociology":
            return PaperScope(paper, optional_subject="sociology")
        return None
    except (ValueError, TypeError, RecursionError):
        return None


def _coverage() -> list[CoverageView]:
    kinds: tuple[SourceKind, ...] = ("pyq", "ncert", "standardBook", "currentAffairs")
    return [{"kind": kind, "status": "unknown", "examined": 0, "expected": None} for kind in kinds]


def _before_cutoff(
    history: AdaptedHistory | None, scope: PaperScope, cutoff: date, target: int,
) -> AdaptedHistory | None:
    """Re-run the reviewed adapter, never trust a precomputed rank/coverage grant.

    This checks shape and chronology, not archive authentication. A real caller
    must still resolve authenticated local archival receipts before invoking it.
    Only the synthetic harness supplies snapshots today.
    """
    if (
        not isinstance(history, AdaptedHistory) or history.scope != scope
        or history.provenance != "synthetic_fixture"
        or history.taxonomy.version.archived_on >= cutoff or not history.coverage
    ):
        return None
    years = tuple(row.year for row in history.coverage)
    if any(type(y) is not int or y >= target for y in years) or years != tuple(
        range(years[0], years[-1] + 1)
    ):
        return None
    exams = []
    for exam in history.exams:
        if exam.exam_date >= cutoff or exam.source.archived_on >= cutoff:
            continue
        receipt = exam.roster_receipt
        expected = exam.expected_count
        if (
            receipt is None or expected is None or receipt.version.archived_on >= cutoff
            or receipt.binding_sha256 != roster_binding(
                scope, exam.exam_date, exam.source, expected, exam.roster
            )
        ):
            receipt, expected = None, None
        questions = tuple(
            replace(q, review=None) if q.review and q.review.version.archived_on >= cutoff else q
            for q in exam.questions
        )
        exams.append(replace(exam, roster_receipt=receipt, expected_count=expected, questions=questions))
    stories = tuple(
        story for story in history.admitted_stories
        if story.review and story.review.version.archived_on < cutoff
        and story.captured_version and story.captured_version.archived_on < cutoff
    )
    return adapt_history(
        scope, (years[0], years[-1]), history.taxonomy, tuple(exams),
        provenance=history.provenance, stories=stories,
    )


def _scope_coverage(history: AdaptedHistory) -> list[CoverageView]:
    rows = _coverage()
    examined = sum(row.tagged + row.untagged for row in history.coverage)
    expected = (
        sum(row.expected or 0 for row in history.coverage)
        if all(row.expected is not None for row in history.coverage) else None
    )
    status = (
        "audited" if expected is not None and examined == expected and not any(
            row.issues for row in history.coverage
        )
        else "partial" if examined
        else "unprocessed" if any(row.expected is not None for row in history.coverage)
        else "unknown"
    )
    rows[0] = {"kind": "pyq", "status": status, "examined": examined, "expected": expected}
    if history.admitted_stories:
        rows[3] = {
            "kind": "currentAffairs", "status": "partial",
            "examined": len(history.admitted_stories), "expected": None,
        }
    return rows


def _ranked_topics(history: AdaptedHistory, cutoff: date) -> CandidateView | AbstainedView:
    slots = {slot.source_ref: slot for slot in history.locators}
    stories = {s.captured_version.ref: s for s in history.admitted_stories if s.captured_version}
    topics: list[TopicView] = []
    for row in rank(
        history.evidence, paper_id=history.scope.trend_id,
        cutoff=cutoff, theme_ids=history.taxonomy.theme_ids,
    )[:20]:
        pins = set(row.evidence_versions)
        citations: list[CitationView] = []
        signals = []
        for event in history.evidence:
            if (
                event.theme_id != row.theme_id or event.available_at >= cutoff
                or (event.source_ref, event.source_version) not in pins
            ):
                continue
            if event.kind == "pyq" and (slot := slots.get(event.source_ref)):
                kind: SourceKind = "pyq"
                title = slot.question_id
                locator = "pp. " + ", ".join(str(page) for page in slot.pages)
            elif event.kind == "current_affairs" and (story := stories.get(event.source_ref)):
                kind = "currentAffairs"
                title = story.story_id
                locator = event.source_ref
            else:
                continue
            citations.append({
                "id": event.event_id, "kind": kind, "title": title, "locator": locator,
                "sourceVersion": event.source_version, "availableOn": event.available_at.isoformat(),
            })
        if not any(ref["kind"] == "pyq" for ref in citations):
            continue
        signals.append("recurrence")
        if any(ref["kind"] == "currentAffairs" for ref in citations):
            signals.append("currentAffairsLink")
        # Opaque taxonomy IDs are all the authenticated adapter carries; do not guess titles.
        topics.append({
            "id": row.theme_id, "title": row.theme_id, "signals": signals,
            "evidence": citations[:100],
        })
    if topics:
        return {"status": "candidate", "topics": topics}
    reason = "sourceGap" if any(row.issues for row in history.coverage) else "noEligibleThemes"
    return {"status": "abstained", "reason": reason}


def _evaluated(history: AdaptedHistory) -> BacktestView | AbstainedView:
    evaluation = evaluate_history(history, k=5)
    report = evaluation.backtest
    if report is None or evaluation.issues or not report.folds:
        return {"status": "abstained", "reason": "sourceGap"}
    observed = {audit.year: audit.observed_theme_ids for audit in history.audits}
    folds = []
    for fold in report.folds:
        truth = observed[fold.year]
        methods = {
            method.method: {
                "matched": len(truth.intersection(method.predicted_theme_ids)),
                "returned": len(method.predicted_theme_ids),
            }
            for method in fold.methods
        }
        folds.append({
            "year": fold.year, "referenceCount": len(truth), "forecast": methods["trend"],
            "frequency": methods["frequency"], "recency": methods["recency"],
        })
    return {
        "status": "evaluated",
        "k": report.k,
        "folds": folds,
        "skipped": [
            {
                "year": row.year,
                "reason": "insufficientHistory" if row.reason == "insufficient_history" else "sourceGap",
            }
            for row in report.skipped
        ],
    }


def _paper(spec: PaperSpec, scope: PaperScope) -> PaperView | None:
    if (
        spec.id != scope.app_id or spec.optional_subject != scope.optional_subject
        or spec.language != (scope.language or "en")
    ):
        return None
    # Assembly uses an empty bank: no source-backed generator or scoring path is wired.
    plan = assemble(spec, ())
    blueprint = {
        "fixture": "fixture", "repository_template": "repositoryTemplate",
        "unverified_custom": "unsupported",
    }[plan.blueprint_status]
    sections: list[SectionView] = []
    for item in plan.sections:
        section = item.spec
        view: SectionView = {
            "id": section.id, "title": section.subject, "present": section.present,
            "attempt": section.attempt, "maxAttempt": section.attempt_ceiling,
            "available": len(item.items), "marksPerQuestion": str(Fraction(section.marks)),
            "wrongMarkFraction": str(section.wrong_mark_fraction),
        }
        if section.word_limit is not None:
            view["wordLimit"] = section.word_limit
        if section.word_min is not None:
            view["wordMin"] = section.word_min
        sections.append(view)
    result: PaperView = {
        "paperId": spec.id, "blueprint": blueprint, "sections": sections,
        "totalAttempts": plan.attempt_count, "totalMarks": str(plan.total_marks),
        "variety": {"status": "notChecked"}, "scoreable": False, "groundingVerified": False,
    }
    if (subject := scope.optional_subject or scope.language):
        result["subject"] = subject
    if spec.duration_minutes is not None:
        result["durationMinutes"] = spec.duration_minutes
    return result


def build_preview(
    paper: str, target_year: int, cutoff: date, *,
    selection: PaperScope | None = None,
    history: AdaptedHistory | None = None,
    blueprint: PaperSpec | None = None,
) -> ForecastPreviewOut:
    """Project trusted, process-local metadata; never deserialize HTTP evidence.

    The active route supplies no history until the independent local receipt
    resolver exists, and no bank or model generation callback is accepted.
    """
    if paper not in PAPER_IDS or type(target_year) is not int or not 2016 <= target_year <= 2100:
        raise ValueError("unknown paper or target year")
    if type(cutoff) is not date or cutoff > date(target_year, 1, 1):
        raise ValueError("invalid forecast cutoff")
    scope = selection if paper in QUALIFIED else PaperScope(paper)
    if scope is not None and scope.app_id != paper:
        scope = None
    view: ScopeView = {"id": UI_PAPER_IDS[paper], "selectionRequired": scope is None}
    out: ForecastPreviewOut = {
        "scope": view, "targetYear": target_year, "cutoff": cutoff.isoformat(),
        "sourceTrust": "unavailable", "coverage": _coverage(),
        "leads": {"status": "abstained", "reason": "sourceGap"},
        "backtest": {"status": "abstained", "reason": "notEvaluated"},
    }
    if scope is None:
        return out
    if (subject := scope.optional_subject or scope.language):
        view["subject"] = subject
    try:
        snapshot = _before_cutoff(history, scope, cutoff, target_year)
        if snapshot is not None:
            coverage = _scope_coverage(snapshot)
            leads = _ranked_topics(snapshot, cutoff)
            backtest = _evaluated(snapshot)
            out.update(sourceTrust=snapshot.provenance, coverage=coverage, leads=leads, backtest=backtest)
    except (ValueError, TypeError, KeyError, AttributeError):
        # Bad or mixed internal source state is unavailable, not empty negative evidence.
        pass
    spec = blueprint or official_prelims_spec(paper)
    if spec is not None:
        try:
            result = _paper(spec, scope)
            if result is not None:
                out["paper"] = result
        except (ValueError, TypeError, KeyError, AttributeError):
            pass
    return out
