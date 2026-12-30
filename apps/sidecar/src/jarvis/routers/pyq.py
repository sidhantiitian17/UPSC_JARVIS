from __future__ import annotations

import base64
import binascii
import sqlite3
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from fastapi import Path as PathParam
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt

from jarvis.library.service import IndexedPdfChanged, IndexedPdfMissing
from jarvis.pyq import (
    answer_keys,
    booklets,
    bouncers,
    candidate_themes,
    distractors,
    drill,
    notebook,
    practice,
    repair,
    sectional,
    sources,
    three_pass,
    trainers,
)
from jarvis.pyq.importer import import_dataset
from jarvis.pyq.insights import practice_insights
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import (
    PyqError,
    get_question,
    list_papers,
    list_questions,
    mark_verified,
    update_question,
)
from jarvis.pyq.tags import add_manual, decide, suggest_batch, suggest_tags
from jarvis.pyq.trends import drift, trends
from jarvis.state import DEFAULT_PYQ, PACKAGED_PYQ, AppState
from jarvis.syllabus.active_ontology import checked_roster


class PaperOut(BaseModel):
    phase: str
    year: int
    paper: str
    total: int
    parsed: int
    failed: int
    reviewed: int
    verified: int


class PyqTagOut(BaseModel):
    node_id: str
    title: str
    status: str
    source: str


class PyqOut(BaseModel):
    id: str
    phase: str
    year: int
    paper: str
    number: int
    page: int | None
    marks: float | None
    negative_marks: float | None
    stem: str
    options: list[str]
    raw_text: str | None
    answer: str | None
    answer_source: str
    suggested_answer: str | None
    status: str
    source_url: str | None
    source_sha256: str | None
    tags: list[PyqTagOut] = []
    review_flags: list[str] = []


class ImportIn(BaseModel):
    root: str | None = None


class ImportOut(BaseModel):
    files: int
    questions: int
    inserted: int
    updated: int
    kept_owner_edits: int
    edition_conflicts: int
    removed_failed: int


Paper = Literal["gs-paper-1", "csat"]


class RepairCounts(BaseModel):
    compare: int
    failed: int
    minor: int


class RepairQueueOut(BaseModel):
    counts: RepairCounts
    question: PyqOut | None
    booklet: str | None


class RepairSaveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stem: str = Field(max_length=20_000)
    options: list[str] = Field(min_length=4, max_length=4)
    compared: Literal[True]


class RereadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    year: int = Field(ge=2000, le=2100)
    paper: Paper


class RereadOut(BaseModel):
    filled: int
    still_failed: int


class AnswerKeyIn(BaseModel):
    """No file means the key that ships with the app."""

    model_config = ConfigDict(extra="forbid")
    year: int = Field(ge=2000, le=2100)
    paper: Paper
    series: Literal["A", "B", "C", "D"]
    url: str | None = Field(default=None, max_length=500)
    csv_text: str | None = Field(default=None, max_length=20_000)
    pdf_base64: str | None = Field(default=None, max_length=14_000_000)


class AnswerKeyApplyIn(AnswerKeyIn):
    token: str = Field(pattern=r"^[0-9a-f]{64}$")
    series_ok: StrictBool
    order_ok: StrictBool


class AnswerKeySkip(BaseModel):
    number: int
    reason: str


class AnswerKeySample(BaseModel):
    number: int
    page: int | None
    stem: str
    options: list[str]
    answer: str


class AnswerKeyPreviewOut(BaseModel):
    token: str
    year: int
    paper: str
    series: str
    url: str
    sha256: str
    booklet_url: str | None
    matched: int
    already: int
    dropped: list[int]
    skipped: list[AnswerKeySkip]
    samples: list[AnswerKeySample]


class AnswerKeyAppliedOut(BaseModel):
    year: int
    paper: str
    series: str
    url: str
    sha256: str
    answers: int
    applied_at: str


class AnswerKeyChangeOut(BaseModel):
    changed: int


class DecisionIn(BaseModel):
    decision: str


class ManualTagIn(BaseModel):
    node_id: str


class BatchIn(BaseModel):
    limit: int = Field(default=20, ge=1, le=100)


class BatchOut(BaseModel):
    tagged: int
    skipped_no_text: int
    already_tagged: int
    remaining: int


class SubjectTrend(BaseModel):
    id: str
    title: str
    counts_by_year: dict[str, float]
    total: float
    share_pct: int


class TrendsOut(BaseModel):
    years: list[int]
    subjects: list[SubjectTrend]
    tagged_questions: int
    questions_with_text: int
    tagged_pct: int | None


class CandidateYear(BaseModel):
    year: int
    local_rows: int
    readable_rows: int
    duplicate_locator_rows: int
    eligible_questions: int
    tagged_questions: int
    missing_tags: int
    multi_tagged_questions: int


class CandidateQuestionRef(BaseModel):
    question_id: str
    year: int
    number: int
    page: int
    revision: str


class CandidateDistractorTerm(BaseModel):
    term: str
    question_count: int
    year_count: int


class CandidateTheme(BaseModel):
    node_id: str
    title: str
    band: Literal["watch", "recurring", "strong_recurrence"]
    distractor_terms: list[CandidateDistractorTerm]
    question_count: int
    year_count: int
    counts_by_year: dict[int, int]
    recent_question_count: int
    recent_year_count: int
    distractor_noted_questions: int
    mistake_label_questions: dict[str, int]
    questions: list[CandidateQuestionRef]
    omitted_questions: int


class CandidateThemesOut(BaseModel):
    level: Literal["microtheme", "topic"] = "microtheme"
    roster_available: bool
    enough_data: bool
    year_from: int | None
    year_to: int | None
    tagged_years: int
    tagged_questions: int
    multi_tagged_questions: int
    years: list[CandidateYear]
    themes: list[CandidateTheme]
    omitted_themes: int


class CandidateHypothesisIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_id: str = Field(min_length=1, max_length=200)
    year_from: int | None = Field(default=None, ge=1900, le=2100)
    year_to: int | None = Field(default=None, ge=1900, le=2100)
    use_ai: StrictBool = True


class CandidateHypothesisOut(BaseModel):
    node_id: str
    label: str
    hypothesis: str
    method: Literal["template", "ai"]
    model: str | None
    notice: str | None


class CandidateQuestionOut(BaseModel):
    question_id: str
    year: int
    number: int
    page: int
    stem: str
    options: list[str]


class DriftRow(BaseModel):
    subject_id: str
    title: str
    weight_share_pct: int
    time_share_pct: int
    verified_minutes: int


class DriftAlert(BaseModel):
    subject_id: str
    kind: str
    weight_share_pct: int
    time_share_pct: int
    text: str


class DriftEvidence(BaseModel):
    roster_available: bool
    local_rows: int
    readable_rows: int
    duplicate_locator_rows: int
    eligible_questions: int
    tagged_questions: int
    missing_tags: int
    tagged_years: int
    checked_sessions: int
    mapped_sessions: int
    unmapped_sessions: int
    invalid_checked_sessions: int
    checked_minutes: float
    mapped_minutes: float
    unmapped_minutes: float


class DriftLevelRow(BaseModel):
    node_id: str
    title: str
    subject_title: str | None
    weight_share_pct: int
    time_share_pct: int
    verified_minutes: int


class DriftLevelAlert(BaseModel):
    node_id: str
    title: str
    kind: str
    weight_share_pct: int
    time_share_pct: int
    text: str


class DriftLevelEvidence(BaseModel):
    tagged_questions: int
    eligible_questions: int
    tagged_years: int
    checked_sessions: int
    mapped_sessions: int
    unmapped_sessions: int
    checked_minutes: float
    mapped_minutes: float
    unmapped_minutes: float


class DriftLevel(BaseModel):
    level: Literal["subject", "topic", "microtheme"]
    enough_data: bool
    message: str
    alerts: list[DriftLevelAlert]
    rows: list[DriftLevelRow]
    omitted_rows: int
    evidence: DriftLevelEvidence


class DriftMainsRow(BaseModel):
    node_id: str
    title: str
    marks: float
    marks_share_pct: int
    time_share_pct: int
    verified_minutes: int


class DriftMainsEvidence(BaseModel):
    local_rows: int
    readable_rows: int
    duplicate_locator_rows: int
    eligible_questions: int
    tagged_questions: int
    missing_tags: int
    tagged_years: int
    questions_without_marks: int
    total_marks: float
    checked_sessions: int
    mapped_sessions: int
    unmapped_sessions: int
    checked_minutes: float
    mapped_minutes: float
    unmapped_minutes: float


class DriftMains(BaseModel):
    enough_data: bool
    message: str
    alerts: list[DriftLevelAlert]
    rows: list[DriftMainsRow]
    evidence: DriftMainsEvidence


class DriftOut(BaseModel):
    enough_data: bool
    message: str
    alerts: list[DriftAlert]
    rows: list[DriftRow]
    evidence: DriftEvidence
    levels: list[DriftLevel]
    mains: DriftMains


class PyqSourceOut(BaseModel):
    chunk_id: int
    document_id: int
    page: int
    char_start: int
    char_end: int
    text: str
    title: str
    matched_terms: list[str]
    coverage: float


class PyqSourcesOut(BaseModel):
    saved: list[PyqSourceOut]
    suggestions: list[PyqSourceOut]


class PyqComparedPassage(PyqSourceOut):
    book_sha256: str


class PracticeSourcesOut(BaseModel):
    attempt_id: str
    question_id: str
    saved: list[PyqComparedPassage]
    suggestions: list[PyqComparedPassage]


class PyqCompareOut(BaseModel):
    year: int
    tags: list[PyqTagOut]
    passages: list[PyqComparedPassage]


class EditIn(BaseModel):
    stem: str | None = None
    options: list[str] | None = None
    answer: str | None = None


Choice = Literal["a", "b", "c", "d"]
ConfidencePct = Literal[25, 50, 75, 90, 100]
MistakeType = Literal["conceptual", "revision", "silly", "over_elimination"]


class PracticeSource(BaseModel):
    page: int | None
    source_url: str | None
    source_sha256: str | None


class PracticeStartOut(PracticeSource):
    attempt_id: str
    resumed: bool
    question_id: str
    year: int
    paper: str
    number: int
    stem: str
    options: list[str]
    started_at: str
    expires_at: str


class ThreePassPlanOut(BaseModel):
    plan_id: str
    question_id: str
    version: int
    stage: Literal[
        "baseline",
        "source_confirmed",
        "second_open",
        "second_failed",
        "second_complete",
        "trap_confirmed",
        "third_open",
        "third_failed",
        "complete",
        "invalidated",
        "clock_blocked",
        "source_unavailable",
        "analysis_unavailable",
    ]
    baseline_attempt_id: str
    second_attempt_id: str | None
    third_attempt_id: str | None
    source_chunk_id: int | None
    second_not_before: str | None
    third_not_before: str | None
    analysis_note: str | None


class ThreePassEnrollmentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool


class ThreePassVersionIn(ThreePassEnrollmentIn):
    version: StrictInt = Field(ge=1)


class ThreePassSourceIn(ThreePassVersionIn):
    chunk_id: StrictInt = Field(ge=1)
    book_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    quote: str = Field(min_length=1, max_length=1000)
    page: StrictInt = Field(ge=1)
    char_start: StrictInt = Field(ge=0)
    char_end: StrictInt = Field(ge=1)
    delay_hours: StrictInt


class ThreePassAnalysisIn(ThreePassVersionIn):
    second_attempt_id: str = Field(min_length=36, max_length=36)
    note: str = Field(min_length=1, max_length=1000)
    delay_hours: StrictInt


class ThreePassOpenIn(ThreePassVersionIn):
    pass_number: StrictInt
    retry_failed: StrictBool = False


class ThreePassOpenOut(BaseModel):
    plan: ThreePassPlanOut
    attempt: PracticeStartOut


class ThreePassResetOut(BaseModel):
    reset: bool


def _confirmed(body: ThreePassEnrollmentIn) -> None:
    if not body.confirmed:
        raise PyqError("Explicit owner confirmation is required.")


class PracticeFinishIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choice: Choice | None
    confidence_pct: ConfidencePct | None = None


class PracticeFinishOut(PracticeSource):
    attempt_id: str
    outcome: Literal["correct", "incorrect", "unscored", "skipped", "expired", "stale"]
    choice: Choice | None
    confidence_pct: ConfidencePct | None
    correct_choice: Choice | None
    elapsed_seconds: int


class PracticeAutopsyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mistake_type: MistakeType


class PracticeAutopsyOut(BaseModel):
    mistake_type: MistakeType
    card_id: int | None
    due: str | None


TrapKind = Literal["extreme_modifier", "word_substitution", "negation_pair"]


class TrapEvidence(BaseModel):
    location: Literal["stem", "a", "b", "c", "d"]
    text: str


class TrapCue(BaseModel):
    kind: TrapKind
    evidence: list[TrapEvidence]


class PracticeTrapsOut(BaseModel):
    rule_version: str
    cues: list[TrapCue]


class TrapStat(BaseModel):
    kind: TrapKind
    eligible_attempts: int
    correct_attempts: int
    distinct_questions: int
    accuracy_pct: int | None


class TrapStatsOut(BaseModel):
    rule_version: str
    eligible_attempts: int
    rows: list[TrapStat]


class PracticeDrillOut(BaseModel):
    drill_id: str
    stage: Literal["solve", "analysis", "notes", "done"]
    stage_until: str | None
    attempt: PracticeStartOut
    verdict: PracticeFinishOut | None
    note: str | None


class DrillSyncIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    continue_to_notes: bool = False


class DrillNoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str = Field(max_length=2000)


class PracticeMistakes(BaseModel):
    conceptual: int
    revision: int
    silly: int
    over_elimination: int


class PracticeCountsOut(BaseModel):
    completed: int
    eligible: int
    correct: int
    incorrect: int
    old_revision: int
    unscored: int
    expired: int
    skipped: int
    stale: int
    invalid: int
    unclassified_incorrect: int
    mistakes: PracticeMistakes
    accuracy_pct: int | None
    median_elapsed_seconds: float | None


class PracticeTopicOut(BaseModel):
    node_id: str | None
    title: str
    counts: PracticeCountsOut


class CalibrationBin(BaseModel):
    confidence_pct: ConfidencePct
    attempts: int
    correct: int
    observed_accuracy_pct: int | None


class CalibrationCohort(BaseModel):
    eligible: int
    with_confidence: int
    missing: int
    brier: float | None
    bins: list[CalibrationBin]


class CalibrationOut(BaseModel):
    first: CalibrationCohort
    repeats: CalibrationCohort


class PracticeInsightsOut(BaseModel):
    overall: PracticeCountsOut
    topics: list[PracticeTopicOut]
    calibration: CalibrationOut


SectionalRubric = Literal["negative_third", "no_penalty"]


class SectionalTopicOut(BaseModel):
    topic_id: str
    title: str
    eligible: int


class SectionalStartIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    topic_id: str = Field(min_length=1, max_length=150)
    size: Literal[5, 10, 20]
    rubric: SectionalRubric


class SectionalChoiceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choice: Choice | None


class SectionalChoiceOut(BaseModel):
    run_id: str
    position: int
    choice: Choice | None


class SectionalItemOut(BaseModel):
    position: int
    question_id: str
    year: int
    number: int
    page: int
    stem: str
    options: list[str]
    source_url: str
    choice: Choice | None


class SectionalGradedItem(BaseModel):
    position: int
    choice: Choice | None
    correct_choice: Choice
    outcome: Literal["correct", "incorrect", "skipped"]


class SectionalGrade(BaseModel):
    points_thirds: int
    max_points_thirds: int
    correct: int
    incorrect: int
    skipped: int
    answers: list[SectionalGradedItem]


class SectionalRunOut(BaseModel):
    run_id: str
    topic_id: str
    topic_title: str
    size: int
    rubric: SectionalRubric
    started_at: str
    expires_at: str
    finished_at: str | None
    status: Literal["active", "timed_out", "finished", "invalidated"]
    invalidated_items: list[int]
    invalidated_reason: Literal["changed_revision", "missing_timing"] | None
    result: SectionalGrade | None
    items: list[SectionalItemOut]


class SectionalTotalsOut(BaseModel):
    runs: int
    scored_runs: int
    invalidated_runs: int
    questions: int
    attempted: int
    correct: int
    incorrect: int
    skipped: int
    accuracy_pct: int | None
    total_seconds: float
    avg_seconds_per_question: float | None


class SectionalTopicTotalsOut(SectionalTotalsOut):
    topic_id: str
    topic_title: str


class SectionalHistoryGrade(BaseModel):
    points_thirds: int
    max_points_thirds: int
    correct: int
    incorrect: int
    skipped: int


class SectionalHistoryOut(BaseModel):
    run_id: str
    topic_id: str
    topic_title: str
    size: int
    rubric: SectionalRubric
    status: Literal["timed_out", "finished", "invalidated"]
    started_at: str
    finished_at: str
    duration_seconds: float
    seconds_per_question: float | None
    accuracy_pct: int | None
    result: SectionalHistoryGrade | None


class SectionalAggregateOut(BaseModel):
    combined: SectionalTotalsOut
    topics: list[SectionalTopicTotalsOut]
    history: list[SectionalHistoryOut]


class BouncerMarkOut(BaseModel):
    saved: bool
    current: bool


class BouncerOut(BaseModel):
    question_id: str
    stem: str
    year: int
    paper: str
    number: int
    page: int | None
    current: bool


class BouncerSuggestionOut(BaseModel):
    question_id: str
    stem: str
    year: int
    number: int
    page: int | None
    score: int
    reasons: list[str]


class StatementPyqOut(BaseModel):
    question_id: str
    year: int
    number: int
    page: int | None
    stem: str


class StatementRoundOut(BaseModel):
    available: bool
    reason: str | None
    label: str
    pyq: StatementPyqOut | None
    statements: list[str]
    choices: list[int]
    fingerprint: str | None
    variant: int


class StatementCheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pyq_id: str
    fingerprint: str = Field(pattern=r"^[0-9a-f]{64}$")
    chosen_count: int | None = Field(default=None, ge=0, le=3)
    marks: list[bool | None] | None = None
    variant: int = Field(default=0, ge=0, le=100000)


class StatementSourceOut(BaseModel):
    title: str
    page: int
    chunk_id: int
    book_sha256: str
    line: str


class StatementVerdictOut(BaseModel):
    statement: str
    truth: bool
    mark: bool | None
    mark_correct: bool | None
    source: StatementSourceOut


class StatementReceiptOut(BaseModel):
    outcome: Literal["correct", "incorrect", "skipped"]
    chosen_count: int | None
    correct_count: int
    verdicts: list[StatementVerdictOut]
    label: str


class DistractorOption(BaseModel):
    choice: str
    text: str
    note: str


class DistractorNotesOut(BaseModel):
    revision: str
    version: int
    options: list[DistractorOption]


class DistractorNotesIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    version: int = Field(ge=0, le=2**63 - 2)
    notes: dict[str, str] = Field(max_length=3)
    confirmed: bool


class DistractorDraftIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    confirmed: bool


class DistractorDraftOption(BaseModel):
    choice: str
    text: str
    draft: str


class DistractorDraftOut(BaseModel):
    # An AI draft is never verified and never saved; the literals keep it that way.
    revision: str
    verified: Literal[False]
    saved: Literal[False]
    label: str
    model: str | None
    notice: str | None
    options: list[DistractorDraftOption]


class DistractorEnrollIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    version: int = Field(ge=0, le=2**63 - 2)
    confirmed: bool


class DistractorEnrollOut(BaseModel):
    card_id: int
    due: str
    already_enrolled: bool
    revision: str
    version: int


class DistractorBrowseEntry(BaseModel):
    question_id: str
    revision: str
    version: int
    year: int
    phase: str
    paper: str
    number: int
    stem: str
    options: list[DistractorOption]


class DistractorBrowseOut(BaseModel):
    entries: list[DistractorBrowseEntry]


class NotebookEntryOut(BaseModel):
    question_id: str
    revision: str
    year: int
    phase: str
    paper: str
    number: int
    token: UUID
    stale: bool
    note: str | None


class NotebookQuestionOut(BaseModel):
    year: int
    phase: str
    paper: str
    number: int
    page: int | None
    stem: str
    options: list[str]
    source_url: str | None
    revision: str
    entry: NotebookEntryOut | None


class NotebookSaveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    token: UUID | None
    note: str = Field(max_length=1000)


class NotebookDeleteOut(BaseModel):
    deleted: Literal[True]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq", tags=["pyq"])

    def mapped(fn):  # maps service errors onto HTTP statuses
        try:
            return fn()
        except KeyError as e:
            raise HTTPException(status_code=404, detail="question not found") from e
        except (
            sectional.SectionalConflict,
            distractors.NoteConflict,
            notebook.NotebookConflict,
            answer_keys.KeyConflict,
        ) as e:
            raise HTTPException(status_code=409, detail=str(e)) from e
        except PyqError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    def guarded(fn):
        def locked():
            with state.lock:
                return fn()

        return mapped(locked)

    def candidate_read(fn):  # noqa: ANN001, ANN202
        # One whole-roster validation in a coherent read snapshot. Observed
        # corruption retires authority after ending the snapshot, not a study credit.
        with state.lock:
            retire = False
            try:
                if state.conn.in_transaction:
                    retire = state.ontology_available
                    return fn(None)
                state.conn.execute("begin")
                try:
                    try:
                        roster = checked_roster(state.conn, available=state.ontology_available)
                    except sqlite3.Error:
                        roster = None
                    retire = state.ontology_available and roster is None
                    return fn(roster)
                finally:
                    state.conn.execute("rollback")
            except candidate_themes.CandidateConflict as e:
                raise HTTPException(409, str(e)) from e
            except PyqError as e:
                raise HTTPException(422, str(e)) from e
            finally:
                if retire:
                    state.invalidate_ontology()

    @router.get("/candidate-themes", response_model=CandidateThemesOut)
    def get_candidate_themes(
        year_from: int | None = Query(None, ge=1900, le=2100),
        year_to: int | None = Query(None, ge=1900, le=2100),
    ) -> dict:
        return candidate_read(
            lambda roster: candidate_themes.candidates(
                state.conn, roster=roster, year_from=year_from, year_to=year_to
            )
        )

    @router.post("/candidate-themes/hypothesis", response_model=CandidateHypothesisOut)
    def post_candidate_hypothesis(body: CandidateHypothesisIn) -> dict:
        # Snapshot the theme under the lock, then draft outside it: a model may
        # take a minute, and the ephemeral draft is never saved.
        report = candidate_read(
            lambda roster: candidate_themes.candidates(
                state.conn, roster=roster, year_from=body.year_from, year_to=body.year_to
            )
        )
        theme = next((t for t in report["themes"] if t["node_id"] == body.node_id), None)
        if theme is None:
            raise HTTPException(409, "This theme is not in the current local sample. Refresh it first.")
        return candidate_themes.hypothesis(
            theme, llm_call=state.study_llm if body.use_ai else None
        )

    @router.get("/candidate-themes/question/{qid}", response_model=CandidateQuestionOut)
    def get_candidate_question(
        qid: str, node_id: str, revision: Annotated[str, Query(pattern=r"^[0-9a-f]{64}$")]
    ) -> dict:
        return candidate_read(
            lambda roster: candidate_themes.question_detail(state.conn, qid, node_id, revision, roster=roster)
        )

    @router.get("/notebook", response_model=list[NotebookEntryOut])
    def list_notebook() -> list[dict]:
        return guarded(lambda: notebook.entries(state.conn))

    @router.get("/notebook/{qid}", response_model=NotebookQuestionOut)
    def open_notebook(
        qid: str, revision: Annotated[str | None, Query(pattern=r"^[0-9a-f]{64}$")] = None
    ) -> dict:
        return guarded(lambda: notebook.preview(state.conn, str(qid), revision))

    @router.put("/notebook/{qid}", response_model=NotebookQuestionOut)
    def save_notebook(qid: str, body: NotebookSaveIn) -> dict:
        token = str(body.token) if body.token else None
        return guarded(lambda: notebook.save(state.conn, str(qid), body.revision, token, body.note))

    @router.delete("/notebook/{qid}/{revision}", response_model=NotebookDeleteOut)
    def delete_notebook(
        qid: str, revision: Annotated[str, PathParam(pattern=r"^[0-9a-f]{64}$")], token: UUID
    ) -> dict:
        return guarded(lambda: notebook.delete(state.conn, str(qid), revision, str(token)))

    @router.post("/import", response_model=ImportOut)
    def import_(body: ImportIn | None = None) -> dict:
        root = Path(body.root) if body and body.root else DEFAULT_PYQ
        return guarded(lambda: import_dataset(state.conn, root, bundled=root == PACKAGED_PYQ))

    @router.get("/repair-queue", response_model=RepairQueueOut)
    def repair_queue(
        kind: Literal["compare", "failed", "minor"] = "compare", after: str | None = None
    ) -> dict:
        return guarded(lambda: repair.queue(state.conn, kind, after))

    @router.put("/repair-queue/{qid}", response_model=PyqOut)
    def save_repair(qid: str, body: RepairSaveIn) -> dict:
        return guarded(lambda: repair.review(state.conn, qid, body.stem, body.options))

    # The PDF is read outside the database lock.
    @router.post("/repair/booklet", response_model=RereadOut)
    def reread_booklet(body: RereadIn) -> dict:
        known = repair.booklet_id(body.year, body.paper)
        if known is None or state.data_dir is None:
            raise HTTPException(404, "The app has no saved booklet for this paper.")
        try:
            data = booklets.read_cached_booklet(state.data_dir, known)
        except booklets.BookletUnavailable as e:
            raise HTTPException(404, str(e)) from e
        blocks = mapped(lambda: repair.read_booklet(data))
        return guarded(lambda: repair.reread(state.conn, body.year, body.paper, blocks))

    def chosen_key(body: AnswerKeyIn) -> dict:
        def read() -> dict:
            pdf = None
            if body.pdf_base64 is not None:
                try:
                    pdf = base64.b64decode(body.pdf_base64, validate=True)
                except (binascii.Error, ValueError) as e:
                    raise PyqError("This PDF could not be read.") from e
            return answer_keys.load(
                body.year, body.paper, body.series, url=body.url, csv_text=body.csv_text, pdf=pdf
            )

        return mapped(read)

    @router.get("/answer-keys", response_model=list[AnswerKeyAppliedOut])
    def list_answer_keys() -> list[dict]:
        return guarded(lambda: answer_keys.applied(state.conn))

    @router.post("/answer-keys/preview", response_model=AnswerKeyPreviewOut)
    def preview_answer_key(body: AnswerKeyIn) -> dict:
        key = chosen_key(body)
        return guarded(lambda: answer_keys.preview(state.conn, key))

    @router.post("/answer-keys/apply", response_model=AnswerKeyChangeOut)
    def apply_answer_key(body: AnswerKeyApplyIn) -> dict:
        key = chosen_key(body)
        return guarded(lambda: answer_keys.apply(state.conn, key, body.token, body.series_ok, body.order_ok))

    @router.delete("/answer-keys/{year}/{paper}", response_model=AnswerKeyChangeOut)
    def remove_answer_key(year: int, paper: Paper) -> dict:
        return guarded(lambda: answer_keys.remove(state.conn, year, paper))

    @router.get("/trends", response_model=TrendsOut)
    def get_trends() -> dict:
        return guarded(lambda: trends(state.conn))

    @router.get("/drift", response_model=DriftOut)
    def get_drift() -> dict:
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(503, "A clean direction comparison snapshot is unavailable.")
            return candidate_read(lambda roster: drift(state.conn, roster=roster))

    @router.get("/traps/stats", response_model=TrapStatsOut)
    def get_trap_stats() -> dict:
        return guarded(lambda: practice.trap_stats(state.conn))

    @router.get("/practice/insights", response_model=PracticeInsightsOut)
    def get_practice_insights() -> dict:
        return guarded(lambda: practice_insights(state.conn))

    @router.get("/sectional/topics", response_model=list[SectionalTopicOut])
    def sectional_topics() -> list[dict]:
        return guarded(lambda: sectional.available_topics(state.conn))

    @router.get("/sectional/active", response_model=SectionalRunOut | None)
    def active_sectional() -> dict | None:
        return guarded(lambda: sectional.active(state.conn))

    @router.get("/sectional/latest", response_model=SectionalRunOut | None)
    def latest_sectional() -> dict | None:
        return guarded(lambda: sectional.latest(state.conn))

    @router.get("/sectional/aggregate", response_model=SectionalAggregateOut)
    def sectional_aggregate(limit: int = Query(50, ge=1, le=200)) -> dict:
        return guarded(lambda: sectional.aggregate(state.conn, limit))

    @router.post("/sectional", response_model=SectionalRunOut)
    def start_sectional(body: SectionalStartIn) -> dict:
        return guarded(lambda: sectional.start(state.conn, body.topic_id, body.size, body.rubric))

    @router.put("/sectional/{run_id}/items/{position}", response_model=SectionalChoiceOut)
    def choose_sectional(run_id: UUID, position: int, body: SectionalChoiceIn) -> dict:
        return guarded(lambda: sectional.choose(state.conn, str(run_id), position, body.choice))

    @router.post("/sectional/{run_id}/finish", response_model=SectionalRunOut)
    def finish_sectional(run_id: UUID) -> dict:
        return guarded(lambda: sectional.finish(state.conn, str(run_id)))

    @router.get("/papers", response_model=list[PaperOut])
    def papers() -> list[dict]:
        return guarded(lambda: list_papers(state.conn))

    @router.get("/bouncers", response_model=list[BouncerOut])
    def list_bouncers() -> list[dict]:
        return guarded(lambda: bouncers.listing(state.conn))


    @router.get("/bouncers/suggestions", response_model=list[BouncerSuggestionOut])
    def bouncer_suggestions(limit: int = Query(10, ge=1, le=25)) -> list[dict]:
        return guarded(lambda: trainers.bouncer_suggestions(state.conn, limit))

    @router.get("/statement-trainer", response_model=StatementRoundOut)
    def statement_trainer(
        pyq_id: str | None = None, variant: int = Query(0, ge=0, le=100000)
    ) -> dict:
        return guarded(lambda: trainers.statement_round(state.conn, pyq_id, variant))

    @router.post("/statement-trainer/check", response_model=StatementReceiptOut)
    def check_statement_trainer(body: StatementCheckIn) -> dict:
        return guarded(
            lambda: trainers.check_statement_round(
                state.conn, body.pyq_id, body.fingerprint, body.chosen_count, body.marks, body.variant
            )
        )

    @router.get("/questions", response_model=list[PyqOut])
    def questions(
        phase: str | None = None,
        year: int | None = None,
        paper: str | None = None,
        status: str | None = None,
        limit: int = Query(200, ge=1, le=500),
        offset: int = Query(0, ge=0),
    ) -> list[dict]:
        return guarded(lambda: list_questions(state.conn, phase, year, paper, status, limit, offset))

    @router.get("/questions/{qid}", response_model=PyqOut)
    def one(qid: str, review_revision: Annotated[str | None, Query(pattern="^[0-9a-f]{64}$")] = None) -> dict:
        def read() -> dict:
            q = get_question(state.conn, qid)
            # The revision covers the prompt, source, status and recorded answer. Whether the answer was
            # verified is for practice and review to check: Explore also lists unverified questions.
            if review_revision and review_revision != question_revision(q):
                raise HTTPException(status_code=409, detail="The original PYQ edition has changed.")
            return q

        return guarded(read)

    @router.put("/questions/{qid}", response_model=PyqOut)
    def edit(qid: str, body: EditIn) -> dict:
        return guarded(lambda: update_question(state.conn, qid, body.stem, body.options, body.answer))

    @router.post("/questions/{qid}/verify", response_model=PyqOut)
    def verify(qid: str) -> dict:
        return guarded(lambda: mark_verified(state.conn, qid))

    @router.get("/questions/{qid}/bouncer", response_model=BouncerMarkOut)
    def bouncer_status(qid: str) -> dict:
        return guarded(lambda: bouncers.status(state.conn, qid))

    @router.put("/questions/{qid}/bouncer", response_model=BouncerMarkOut)
    def save_bouncer(qid: str) -> dict:
        return guarded(lambda: bouncers.mark(state.conn, qid))

    @router.delete("/questions/{qid}/bouncer", response_model=BouncerMarkOut)
    def remove_bouncer(qid: str) -> dict:
        return guarded(lambda: bouncers.remove(state.conn, qid))

    @router.post("/questions/{qid}/bouncer/practice", response_model=PracticeStartOut)
    def practise_bouncer(qid: str) -> dict:
        return guarded(lambda: bouncers.start(state.conn, qid))

    @router.post("/questions/{qid}/practice", response_model=PracticeStartOut)
    def begin_practice(qid: str) -> dict:
        return guarded(lambda: practice.start(state.conn, qid))

    @router.post("/questions/{qid}/drill", response_model=PracticeDrillOut)
    def begin_drill(qid: str) -> dict:
        return guarded(lambda: drill.start(state.conn, qid))

    @router.post("/drill/{drill_id}/sync", response_model=PracticeDrillOut)
    def sync_drill(drill_id: UUID, body: DrillSyncIn) -> dict:
        return guarded(lambda: drill.sync(state.conn, str(drill_id), body.continue_to_notes))

    @router.put("/drill/{drill_id}/note", response_model=PracticeDrillOut)
    def save_drill_note(drill_id: UUID, body: DrillNoteIn) -> dict:
        return guarded(lambda: drill.save_note(state.conn, str(drill_id), body.note))

    @router.post("/practice/{attempt_id}/finish", response_model=PracticeFinishOut)
    def finish_practice(attempt_id: UUID, body: PracticeFinishIn) -> dict:
        return guarded(lambda: practice.finish(state.conn, str(attempt_id), body.choice, body.confidence_pct))

    @router.post("/practice/{attempt_id}/autopsy", response_model=PracticeAutopsyOut)
    def autopsy_practice(attempt_id: UUID, body: PracticeAutopsyIn) -> dict:
        return guarded(lambda: practice.autopsy(state.conn, str(attempt_id), body.mistake_type))

    @router.get("/practice/{attempt_id}/distractors", response_model=DistractorNotesOut)
    def get_distractor_notes(attempt_id: UUID) -> dict:
        return guarded(lambda: distractors.get(state.conn, str(attempt_id)))

    @router.put("/practice/{attempt_id}/distractors", response_model=DistractorNotesOut)
    def save_distractor_notes(attempt_id: UUID, body: DistractorNotesIn) -> dict:
        return guarded(
            lambda: distractors.save(
                state.conn, str(attempt_id), body.revision, body.version, body.notes, body.confirmed
            )
        )

    @router.post("/practice/{attempt_id}/distractors/draft", response_model=DistractorDraftOut)
    def draft_distractor_notes(attempt_id: UUID, body: DistractorDraftIn) -> dict:
        # Not guarded: study_llm must not run while holding state.lock.
        return mapped(lambda: distractors.draft(state, str(attempt_id), body.confirmed))

    @router.post("/practice/{attempt_id}/distractors/enroll", response_model=DistractorEnrollOut)
    def enroll_distractor_notes(attempt_id: UUID, body: DistractorEnrollIn) -> dict:
        return guarded(
            lambda: distractors.enroll(
                state.conn, str(attempt_id), body.revision, body.version, body.confirmed
            )
        )

    @router.get("/distractor-notes", response_model=DistractorBrowseOut)
    def browse_distractor_notes(
        q: str = Query("", max_length=200), limit: int = Query(50, ge=1, le=100)
    ) -> dict:
        return guarded(lambda: distractors.browse(state.conn, q, limit))

    @router.get("/practice/{attempt_id}/traps", response_model=PracticeTrapsOut)
    def practice_traps(attempt_id: UUID) -> dict:
        return guarded(lambda: practice.wording_cues(state.conn, str(attempt_id)))

    @router.get("/questions/{qid}/three-pass", response_model=ThreePassPlanOut | None)
    def three_pass_plan(qid: str) -> dict | None:
        return guarded(lambda: three_pass.get(state.conn, qid))

    @router.post("/practice/{attempt_id}/three-pass", response_model=ThreePassPlanOut)
    def enroll_three_pass(attempt_id: UUID, body: ThreePassEnrollmentIn) -> dict:
        def run():
            _confirmed(body)
            return three_pass.enroll(state.conn, str(attempt_id))

        return guarded(run)

    @router.post("/three-pass/{plan_id}/source", response_model=ThreePassPlanOut)
    def confirm_three_pass_source(plan_id: UUID, body: ThreePassSourceIn) -> dict:
        def run():
            _confirmed(body)
            selected = body.model_dump(exclude={"confirmed", "version", "delay_hours"})
            return three_pass.confirm_source(
                state.conn, str(plan_id), body.version, selected, body.delay_hours
            )

        return guarded(run)

    @router.post("/three-pass/{plan_id}/analysis", response_model=ThreePassPlanOut)
    def confirm_three_pass_analysis(plan_id: UUID, body: ThreePassAnalysisIn) -> dict:
        def run():
            _confirmed(body)
            return three_pass.confirm_analysis(
                state.conn, str(plan_id), body.version, body.second_attempt_id, body.note, body.delay_hours
            )

        return guarded(run)

    @router.post("/three-pass/{plan_id}/open", response_model=ThreePassOpenOut)
    def open_three_pass(plan_id: UUID, body: ThreePassOpenIn) -> dict:
        def run():
            _confirmed(body)
            return three_pass.open_pass(
                state.conn, str(plan_id), body.version, body.pass_number, retry_failed=body.retry_failed
            )

        return guarded(run)

    @router.delete("/three-pass/{plan_id}", response_model=ThreePassResetOut)
    def reset_three_pass(plan_id: UUID, body: ThreePassVersionIn) -> dict:
        def run():
            _confirmed(body)
            three_pass.reset(state.conn, str(plan_id), body.version)
            return {"reset": True}

        return guarded(run)

    @router.get("/practice/{attempt_id}/sources", response_model=PracticeSourcesOut)
    def practice_sources(attempt_id: UUID) -> dict:
        try:
            return guarded(lambda: sources.receipt_matches(state.conn, str(attempt_id)))
        except IndexedPdfMissing as e:
            raise HTTPException(status_code=410, detail=str(e)) from e
        except IndexedPdfChanged as e:
            raise HTTPException(status_code=409, detail=str(e)) from e

    @router.get("/questions/{qid}/sources", response_model=PyqSourcesOut)
    def search_sources(
        qid: str,
        limit: int = Query(5, ge=1, le=sources.MAX_RESULTS),
        min_coverage: float = Query(sources.DEFAULT_COVERAGE, ge=sources.MIN_COVERAGE, le=1.0),
    ) -> dict:
        return guarded(lambda: sources.matches(state.conn, qid, limit, min_coverage))

    @router.get("/questions/{qid}/sources/compare", response_model=PyqCompareOut)
    def compare_sources(qid: str, chunk_id: Annotated[list[int], Query(min_length=2, max_length=3)]) -> dict:
        try:
            return guarded(lambda: sources.compare(state.conn, qid, chunk_id))
        except IndexedPdfMissing as e:
            raise HTTPException(status_code=410, detail=str(e)) from e
        except IndexedPdfChanged as e:
            raise HTTPException(status_code=409, detail=str(e)) from e

    @router.put("/questions/{qid}/sources/{chunk_id}", response_model=PyqSourcesOut)
    def save_source(qid: str, chunk_id: int) -> dict:
        return guarded(lambda: sources.save(state.conn, qid, chunk_id))

    @router.delete("/questions/{qid}/sources/{chunk_id}", response_model=PyqSourcesOut)
    def remove_source(qid: str, chunk_id: int) -> dict:
        return guarded(lambda: sources.remove(state.conn, qid, chunk_id))

    @router.post("/questions/{qid}/suggest-tags", response_model=list[PyqTagOut])
    def suggest(qid: str) -> list[dict]:
        return mapped(lambda: suggest_tags(state.conn, state.llm, qid, lock=state.lock))

    @router.put("/questions/{qid}/tags/{node_id}", response_model=list[PyqTagOut])
    def decide_tag(qid: str, node_id: str, body: DecisionIn) -> list[dict]:
        return guarded(lambda: decide(state.conn, qid, node_id, body.decision))

    @router.post("/questions/{qid}/tags", response_model=list[PyqTagOut])
    def add_tag(qid: str, body: ManualTagIn) -> list[dict]:
        return guarded(lambda: add_manual(state.conn, qid, body.node_id))

    @router.post("/suggest-tags", response_model=BatchOut)
    def batch(body: BatchIn) -> dict:
        return mapped(lambda: suggest_batch(state.conn, lambda: state.llm, body.limit, lock=state.lock))

    return router
