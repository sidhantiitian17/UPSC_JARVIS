"""Versioned paper shapes for generated practice; never an official-score specification."""

from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from typing import Literal

Kind = Literal["mcq", "written"]
BlueprintStatus = Literal["fixture", "repository_template", "unverified_custom"]

PAPER_IDS = frozenset({
    "prelims_gs1", "prelims_csat", "mains_essay",
    "mains_gs1", "mains_gs2", "mains_gs3", "mains_gs4",
    "mains_qualifying_english", "mains_qualifying_language",
    "mains_optional_i", "mains_optional_ii",
})
_LIMIT = 512


def _label(value: str) -> bool:
    return isinstance(value, str) and bool(value) and value == value.strip() and value.isprintable()


def _points(value: int | Fraction, *, allow_zero: bool = False) -> Fraction:
    if type(value) not in (int, Fraction) or not (0 <= value <= 1000) or (value == 0 and not allow_zero):
        raise ValueError("Marks must be an exact bounded rational number.")
    return Fraction(value)


@dataclass(frozen=True, slots=True)
class SourceRef:
    """Pointer only; source contents and verification state stay in their original store."""

    document_id: str
    revision: str
    locator: str

    def __post_init__(self) -> None:
        if not all(_label(v) and len(v) <= 512 for v in (self.document_id, self.revision, self.locator)):
            raise ValueError("Provide a visible source identity, revision and locator.")


@dataclass(frozen=True, slots=True)
class SectionSpec:
    id: str
    subject: str
    kind: Kind
    present: int
    attempt: int
    marks: int | Fraction
    word_limit: int | None = None
    max_attempt: int | None = None
    word_min: int | None = None
    wrong_mark_fraction: Fraction = Fraction(0)

    def __post_init__(self) -> None:
        if not _label(self.id) or not _label(self.subject) or self.kind not in ("mcq", "written"):
            raise ValueError("A section needs a visible ID, subject and supported question kind.")
        if any(type(v) is not int for v in (self.present, self.attempt, self.attempt_ceiling)):
            raise ValueError("Question counts must be integers.")
        if not 0 <= self.attempt <= self.attempt_ceiling <= self.present <= _LIMIT or self.present == 0:
            raise ValueError("Section presented and attempted counts are not feasible.")
        _points(self.marks)
        penalty = _points(self.wrong_mark_fraction, allow_zero=True)
        if penalty > 1 or (self.kind != "mcq" and penalty != 0):
            raise ValueError("A wrong-answer fraction applies only to objective sections.")
        if self.word_min is not None and self.word_limit is None:
            raise ValueError("A word range must have an upper limit.")
        for limit in (self.word_min, self.word_limit):
            if limit is not None and (type(limit) is not int or not 1 <= limit <= 5000):
                raise ValueError("Word limits must be positive bounded integers.")
        if self.word_min is not None and self.word_limit is not None and self.word_min > self.word_limit:
            raise ValueError("The lower word limit cannot be greater than the upper limit.")
        if self.kind == "mcq" and self.word_limit is not None:
            raise ValueError("An MCQ section cannot set a writing word limit.")

    @property
    def attempt_ceiling(self) -> int:
        return self.attempt if self.max_attempt is None else self.max_attempt


@dataclass(frozen=True, slots=True)
class PaperSpec:
    id: str
    version: str
    sections: tuple[SectionSpec, ...]
    source_refs: tuple[SourceRef, ...] = ()
    duration_minutes: int | None = None
    fixture: bool = True
    language: str = "en"
    optional_subject: str | None = None
    required_attempts: int | None = None

    def __post_init__(self) -> None:
        if self.id not in PAPER_IDS or not _label(self.version) or not _label(self.language):
            raise ValueError("Unknown paper or missing paper version/language.")
        if self.id.startswith("mains_optional") != (self.optional_subject is not None):
            raise ValueError("Provide an optional subject only for an optional paper.")
        if self.optional_subject is not None and not _label(self.optional_subject):
            raise ValueError("Optional papers require a visible subject identity.")
        if self.id == "mains_qualifying_english" and self.language != "en":
            raise ValueError("Qualifying English requires English.")
        if self.id == "mains_qualifying_language" and self.language == "en":
            raise ValueError("Select a distinct qualifying Indian language.")
        if type(self.sections) is not tuple or not self.sections or any(
            not isinstance(s, SectionSpec) for s in self.sections
        ):
            raise ValueError("Paper requires an immutable tuple of sections.")
        if len({s.id for s in self.sections}) != len(self.sections) or self.present_count > _LIMIT:
            raise ValueError("Paper sections must be unique and the presented total bounded.")
        kind = "mcq" if self.id.startswith("prelims") else "written"
        if any(s.kind != kind for s in self.sections):
            raise ValueError("The section question kind does not match this paper.")
        if type(self.source_refs) is not tuple or not all(isinstance(r, SourceRef) for r in self.source_refs):
            raise ValueError("Paper source references must be an immutable tuple.")
        if type(self.fixture) is not bool:
            raise ValueError("Blueprint fixture status must be explicit.")
        if not self.fixture and (not self.source_refs or self.duration_minutes is None):
            raise ValueError("A non-fixture blueprint needs pinned sources and a duration.")
        if self.duration_minutes is not None and (
            type(self.duration_minutes) is not int or not 1 <= self.duration_minutes <= 360
        ):
            raise ValueError("Duration must be between 1 and 360 minutes.")
        if type(self.attempt_count) is not int or not (
            0 < self.attempt_count and
            sum(s.attempt for s in self.sections) <= self.attempt_count <=
            sum(s.attempt_ceiling for s in self.sections)
        ):
            raise ValueError("Required attempts are not feasible across the section choices.")
        if self._marks(extreme="low") != self._marks(extreme="high"):
            raise ValueError("Allowed choices have ambiguous total marks.")

    @property
    def blueprint_status(self) -> BlueprintStatus:
        """Only exact matches to the pinned repository shape get template status.

        A caller-provided reference is never authority. This is still a
        generated-practice design, not authentication of an official exam.
        """
        if self.fixture:
            return "fixture"
        known = official_prelims_spec(self.id, self.version, language=self.language)
        if known is not None and known == self:
            return "repository_template"
        return "unverified_custom"

    @property
    def present_count(self) -> int:
        return sum(s.present for s in self.sections)

    @property
    def attempt_count(self) -> int:
        return (
            sum(s.attempt for s in self.sections)
            if self.required_attempts is None
            else self.required_attempts
        )

    def _marks(self, *, extreme: Literal["low", "high"]) -> Fraction:
        marks = sum((s.attempt * Fraction(s.marks) for s in self.sections), start=Fraction(0))
        remaining = self.attempt_count - sum(s.attempt for s in self.sections)
        for s in sorted(self.sections, key=lambda s: s.marks, reverse=extreme == "high"):
            taken = min(remaining, s.attempt_ceiling - s.attempt)
            marks += taken * s.marks
            remaining -= taken
        return marks

    @property
    def total_marks(self) -> Fraction:
        return self._marks(extreme="low")


PRELIMS_BLUEPRINT_VERSION = "jarvis-prelims-practice-v1"
_REPO_REVISION = "dbda754f016f515d9e98029a76f5277411ffe160"
_PRELIMS_SOURCES = (
    SourceRef("UPSC_JARVIS", _REPO_REVISION, "apps/sidecar/src/jarvis/pyq/full_exam.py:_validate"),
    SourceRef("UPSC_JARVIS", _REPO_REVISION, "apps/sidecar/src/jarvis/pyq/repair.py:TOTALS"),
    SourceRef(
        "UPSC_JARVIS", _REPO_REVISION,
        "apps/desktop/src/renderer/src/pyq/full-exam-panel.tsx:FullExamWorkspace",
    ),
)


def official_prelims_spec(
    paper_id: str, version: str = PRELIMS_BLUEPRINT_VERSION, *, language: str = "en"
) -> PaperSpec | None:
    """Practice-only shape pinned to the repo's 100/80 roster and marking defaults.

    This is not an official future paper or answer key. An unsupported
    paper/blueprint version must use a separately reviewed explicit PaperSpec
    rather than guessing required sections.
    """
    count = {"prelims_gs1": 100, "prelims_csat": 80}.get(paper_id)
    if count is None or version != PRELIMS_BLUEPRINT_VERSION or language not in ("en", "hi"):
        return None
    section = SectionSpec(
        "objective", "general_studies" if paper_id == "prelims_gs1" else "aptitude",
        "mcq", count, count, Fraction(200, count), wrong_mark_fraction=Fraction(1, 3),
    )
    return PaperSpec(
        paper_id, version, (section,), source_refs=_PRELIMS_SOURCES, duration_minutes=120,
        fixture=False, language=language,
    )
