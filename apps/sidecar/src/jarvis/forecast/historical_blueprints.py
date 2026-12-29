"""Historical paper metadata, not a provider of official or predicted papers.

The pinned 2024 audit digests identify *observations*, not approved formats.
Only an app-owned, independently trusted source/owner-review resolver may
supply acceptance evidence. No such live resolver is wired by this module;
without it every supported observation is pending. A manifest hash checks
consistency, not authenticity. Never accept an HTTP/request-supplied resolver
or review object as authority. No question text is included.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from dataclasses import asdict, dataclass, field
from typing import Literal, Protocol

from jarvis.forecast.blueprints import PAPER_IDS
from jarvis.mains import paper_format
from jarvis.mains.full_paper_artifact import PAPER_MS

FORMAT_VERSION = "historical-mains-blueprint-v1"
# Historical scheme totals only (2025 Notice, printed pp. 24–25).
# They don't prove question counts, group hierarchy, or later exam rules.
SCHEME_2025_NOTICE = (
    "https://www.upsc.gov.in/uploads/2026/05/"
    "Civil-Services-Preliminary-Examination-2025-Notice-E.pdf#page=24"
)
SCHEME_2025_NOTICE_PAGES = (24, 25)
SHA256 = re.compile(r"[0-9a-f]{64}")
Status = Literal[
    "not_catalogued", "unsupported_format", "awaiting_owner_review",
    "authority_unavailable", "rejected_review", "historical_reviewed_shape",
]
Format = Literal["gs1", "essay", "sociology-ii", "unsupported"]


def scheme_2025_marks(paper_id: str) -> int | None:
    """Reference totals only; not a registry acceptance or current-year scheme."""
    if paper_id in ("mains_qualifying_english", "mains_qualifying_language"):
        return 300
    if paper_id in PAPER_IDS and paper_id.startswith("mains_"):
        return 250
    return None


def _visible(value: str, limit: int = 128) -> bool:
    return (
        isinstance(value, str) and bool(value) and len(value) <= limit
        and value == value.strip() and value.isprintable()
    )


def _sha(value: str) -> bool:
    return isinstance(value, str) and SHA256.fullmatch(value) is not None


@dataclass(frozen=True, slots=True)
class HistoricalScope:
    year: int
    paper_id: str
    language: str = "en"
    optional_subject: str | None = None

    def __post_init__(self) -> None:
        if type(self.year) is not int or not 1950 <= self.year <= 2100:
            raise ValueError("Provide an explicit historical edition year.")
        if (
            not isinstance(self.paper_id, str)
            or self.paper_id not in PAPER_IDS
            or not self.paper_id.startswith("mains_")
        ):
            raise ValueError("Choose a Mains paper.")
        if not _visible(self.language):
            raise ValueError("Provide an explicit language.")
        if self.paper_id.startswith("mains_optional") != (self.optional_subject is not None):
            raise ValueError("Choose the optional subject only for optional papers.")
        if self.optional_subject is not None and not _visible(self.optional_subject):
            raise ValueError("Provide an optional subject identity.")
        if (
            self.paper_id == "mains_qualifying_english" and self.language != "en"
            or self.paper_id == "mains_qualifying_language" and self.language == "en"
        ):
            raise ValueError("Choose the qualifying paper's actual language.")


@dataclass(frozen=True, slots=True)
class ReviewBinding:
    scope: HistoricalScope
    version: str
    pdf_sha256: str
    audit_sha256: str


@dataclass(frozen=True, slots=True)
class HistoricalHint:
    binding: ReviewBinding
    format: Format
    page_count: int
    observed_group_count: int | None
    instruction_page: int

    @property
    def pdf_sha256(self) -> str:
        return self.binding.pdf_sha256


# Numeric/identifier observations from source audits, not a reviewed source
# registry. No marks or word-limit assignments for unreviewed groups.
_GS_AUDIT = "8ba2fc352928b70dc96a3731c4a8123a237b9210f476c91feab20e0cdef6d618"
_GS4_ESSAY_AUDIT = "70b4ac730a4d3629f2a59d4a1935a8da19c887828f1ac35ef1c16a34536d7b9a"
_SOC_AUDIT = "f350fd1667af481b7c6bbf5628270d526c58e63ce60984fd5fcda191048f4584"
# (paper, optional, format, source digest, audit digest, pages, observed groups, instruction page)
_2024 = (
    (
        "mains_gs1", None, "gs1",
        "9c7a61d0c187551858a99f0c61957c070eb95cb86279d00b8c1f865e7a5e45fd",
        _GS_AUDIT, 4, 20, 1,
    ),
    (
        "mains_gs2", None, "unsupported",
        "179d7c49d3a8a2687c48fb8bde2b140200dd78ed392cec27873ec499ccd577b8",
        _GS_AUDIT, 4, 20, 1,
    ),
    (
        "mains_gs3", None, "unsupported",
        "e84b4cd672d5aa980f0cb2d543f85b7f463991903813c03fe5ff7799a8eca909",
        _GS_AUDIT, 4, 20, 1,
    ),
    (
        "mains_gs4", None, "unsupported",
        "92b215497de8f279693249ec21a535a34a9a94399a9f273d92b61dfc74b17169",
        _GS4_ESSAY_AUDIT, 16, 12, 1,
    ),
    (
        "mains_essay", None, "essay",
        "a8143c094ff0091f040924f0821cef44fd16dafbc34b40f4a657c5c6b063b4a7",
        _GS4_ESSAY_AUDIT, 4, 8, 2,
    ),
    (
        "mains_optional_ii", "sociology", "sociology-ii",
        "f71089312215c87336bb3ee921ab71c82ee9f50fa6796b30a426a604ab556c89",
        _SOC_AUDIT, 4, 8, 1,
    ),
)


def historical_hint(scope: HistoricalScope) -> HistoricalHint | None:
    if scope.year != 2024 or scope.language not in ("en", "hi"):
        return None
    for paper, optional, kind, pdf, audit, pages, groups, instruction in _2024:
        if (scope.paper_id, scope.optional_subject) == (paper, optional):
            return HistoricalHint(
                ReviewBinding(scope, FORMAT_VERSION, pdf, audit), kind, pages, groups, instruction
            )
    return None


@dataclass(frozen=True, slots=True)
class HistoricalPart:
    part_id: str
    marks: int
    source_page: int
    word_min: int | None = None
    word_limit: int | None = None
    source_end_page: int | None = None  # Inclusive; None means a one-page part.


@dataclass(frozen=True, slots=True)
class HistoricalGroup:
    group_id: str
    section: Literal["A", "B"] | None
    parts: tuple[HistoricalPart, ...]


@dataclass(frozen=True, slots=True)
class ChoiceRule:
    compulsory_group_ids: tuple[str, ...]
    choose_additional: int
    min_additional_a: int
    min_additional_b: int


@dataclass(frozen=True, slots=True)
class HistoricalShape:
    groups: tuple[HistoricalGroup, ...]
    choice: ChoiceRule
    duration_minutes: int
    instruction_pages: tuple[int, ...]
    has_within_group_alternatives: bool


@dataclass(frozen=True, slots=True)
class OwnerReview:
    """Return only from the independently trusted resolver, never from a request."""

    binding: ReviewBinding
    shape: HistoricalShape
    manifest_sha256: str
    review_id: str
    source_proof_sha256: str
    owner_reviewed: bool
    source_verified: bool


class HistoricalAuthority(Protocol):
    def resolve(self, binding: ReviewBinding) -> OwnerReview | None:
        """Look up actual source/version proof and owner-reviewed exact shape.

        The app's authority boundary must establish both approvals independent
        of request text. A digest or Boolean from a caller is not a proof.
        """


def manifest_digest(binding: ReviewBinding, shape: HistoricalShape) -> str:
    """Integrity binding only, including edition, version, every group and part."""
    body = json.dumps(
        [FORMAT_VERSION, asdict(binding), asdict(shape)],
        ensure_ascii=True, sort_keys=True, separators=(",", ":"),
    ).encode("ascii")
    return hashlib.sha256(body).hexdigest()


@dataclass(frozen=True, slots=True)
class Lookup:
    status: Status
    hint: HistoricalHint | None
    shape: HistoricalShape | None = None
    review_id: str | None = None
    preview_only: bool = field(init=False, default=True)
    scoreable: bool = field(init=False, default=False)
    grounding_verified: bool = field(init=False, default=False)

    @property
    def owner_reviewed(self) -> bool:
        """Format review only, not question-level authenticity or generation approval."""
        return self.status == "historical_reviewed_shape" and self.shape is not None

    def permits_selection(self, selected: tuple[str, ...]) -> bool:
        if not self.owner_reviewed or self.hint is None or self.shape is None:
            return False
        return _selection_valid(self.hint, self.shape, selected)


def _part_valid(part: HistoricalPart, pages: int) -> bool:
    if (
        type(part) is not HistoricalPart or not _visible(part.part_id, 32)
        or type(part.marks) is not int or not 1 <= part.marks <= 300
        or type(part.source_page) is not int or not 1 <= part.source_page <= pages
        or part.source_end_page is not None and (
            type(part.source_end_page) is not int or not part.source_page <= part.source_end_page <= pages
        )
    ):
        return False
    for word in (part.word_min, part.word_limit):
        if word is not None and (type(word) is not int or not 1 <= word <= 5000):
            return False
    return part.word_min is None or (
        part.word_limit is not None and part.word_min <= part.word_limit
    )


def _group_valid(group: HistoricalGroup, pages: int) -> bool:
    if (
        type(group) is not HistoricalGroup or group.section not in (None, "A", "B")
        or type(group.parts) is not tuple or not 1 <= len(group.parts) <= 30
        or not all(_part_valid(p, pages) for p in group.parts)
    ):
        return False
    ids = [unicodedata.normalize("NFC", p.part_id).casefold() for p in group.parts]
    return len(ids) == len(set(ids)) and ("whole" not in ids or len(ids) == 1)


def _expected_rule(kind: Format) -> ChoiceRule:
    if kind == "gs1":
        return ChoiceRule(tuple(f"Q{n}" for n in range(1, 21)), 0, 0, 0)
    if kind == "essay":
        return ChoiceRule((), 2, 1, 1)
    if kind == "sociology-ii":
        return ChoiceRule(("Q1", "Q5"), 3, 1, 1)
    raise ValueError("Unimplemented historical format.")


def _observed_pages(kind: Format, group_number: int) -> frozenset[int]:
    # Observed physical PDF pages of top-level question IDs. If independent
    # review disagrees, require a newly audited version rather than guessing.
    if kind == "gs1":
        return frozenset({2 if group_number <= 8 else 3 if group_number <= 16 else 4})
    if kind == "essay":
        return frozenset({2 if group_number <= 4 else 3})
    if kind == "sociology-ii":
        if group_number == 3:
            return frozenset({2, 3})
        return frozenset({2 if group_number <= 2 else 3 if group_number <= 5 else 4})
    raise ValueError("Unimplemented historical format.")


def _group_pages(group: HistoricalGroup) -> frozenset[int]:
    return frozenset(
        page for part in group.parts for page in range(
            part.source_page,
            (part.source_page if part.source_end_page is None else part.source_end_page) + 1,
        )
    )


def _shape_valid(hint: HistoricalHint, shape: HistoricalShape) -> bool:
    if (
        hint.format == "unsupported" or type(shape) is not HistoricalShape
        or type(shape.groups) is not tuple or len(shape.groups) != hint.observed_group_count
        or not all(_group_valid(g, hint.page_count) for g in shape.groups)
        or tuple(g.group_id for g in shape.groups) != tuple(f"Q{n}" for n in range(1, len(shape.groups) + 1))
        or type(shape.choice) is not ChoiceRule
        or type(shape.choice.compulsory_group_ids) is not tuple
        or any(type(n) is not int for n in (
            shape.choice.choose_additional, shape.choice.min_additional_a, shape.choice.min_additional_b,
        ))
        or shape.choice != _expected_rule(hint.format)
        or sum(len(g.parts) for g in shape.groups) > 128
        or shape.has_within_group_alternatives is not False
        or type(shape.duration_minutes) is not int or shape.duration_minutes * 60_000 != PAPER_MS
        or type(shape.instruction_pages) is not tuple or hint.instruction_page not in shape.instruction_pages
        or not all(type(p) is int and 1 <= p <= hint.page_count for p in shape.instruction_pages)
        or len(set(shape.instruction_pages)) != len(shape.instruction_pages)
    ):
        return False
    if any(
        _group_pages(group) != _observed_pages(hint.format, n)
        for n, group in enumerate(shape.groups, 1)
    ):
        return False
    if hint.format == "gs1":
        for n, group in enumerate(shape.groups, 1):
            if (
                group.section is not None or len(group.parts) != 1
                or group.parts[0].part_id != "whole"
                or group.parts[0].marks != (10 if n <= 10 else 15)
            ):
                return False
        return True

    for n, group in enumerate(shape.groups, 1):
        if group.section != ("A" if n <= 4 else "B"):
            return False
        if hint.format == "essay":
            if (
                len(group.parts) != 1 or group.parts[0].part_id != "whole"
                or group.parts[0].marks != 125
                or (group.parts[0].word_min, group.parts[0].word_limit) != (1000, 1200)
            ):
                return False
        elif (
            sum(part.marks for part in group.parts) != 50
            or n in (1, 5) and (
                len(group.parts) != 5
                or any((part.marks, part.word_limit) != (10, 150) for part in group.parts)
            )
        ):
            return False
    return True


def _selection_valid(hint: HistoricalHint, shape: HistoricalShape, selected: tuple[str, ...]) -> bool:
    if (
        type(selected) is not tuple or len(selected) > len(shape.groups)
        or not all(isinstance(g, str) for g in selected)
    ):
        return False
    chosen = set(selected)
    groups = {group.group_id: group for group in shape.groups}
    required = set(shape.choice.compulsory_group_ids)
    extra = chosen - required
    if (
        len(chosen) != len(selected) or not chosen <= groups.keys() or not required <= chosen
        or len(extra) != shape.choice.choose_additional
        or sum(groups[g].section == "A" for g in extra) < shape.choice.min_additional_a
        or sum(groups[g].section == "B" for g in extra) < shape.choice.min_additional_b
        # These supported 2024 format shapes have a 250-mark presented
        # attempt. Do not derive their layout from the later 2025 notice.
        or sum(p.marks for g in chosen for p in groups[g].parts) != 250
    ):
        return False
    if hint.format == "gs1":
        # Same 20-group 10+10-mark-class invariant as the existing GS
        # full-paper artifact, without constructing prompts or touching its DB.
        return len(chosen) == 20

    # Re-use the existing official-format preview validator only *after*
    # independently reviewed authority binding and exact metadata checks.
    try:
        paper_format.preview(paper_format.PaperFormatIn(
            paper="essay" if hint.format == "essay" else "sociology-ii",
            year=hint.binding.scope.year,
            source_locator=f"sha256:{hint.pdf_sha256}",
            owner_reviewed=True,
            has_within_group_alternatives=shape.has_within_group_alternatives,
            groups=[
                paper_format.Group(
                    group_id=g.group_id, section=g.section, selected=g.group_id in chosen,
                    parts=[paper_format.Part(part_id=p.part_id, marks=p.marks) for p in g.parts],
                ) for g in shape.groups
            ],
        ))
    except (ValueError, TypeError):
        return False
    return True


def lookup(scope: HistoricalScope, *, authority: HistoricalAuthority | None = None) -> Lookup:
    """Resolve exact historical format; default is unaccepted and read-only.

    Only an independent app-owned authority object is a trust boundary. No
    caller-supplied digest/approval request is accepted as a substitute.
    """
    if scope.year > 2026:
        return Lookup("not_catalogued", None)
    hint = historical_hint(scope)
    if scope.paper_id.startswith("mains_qualifying_") or hint and hint.format == "unsupported":
        return Lookup("unsupported_format", hint)
    if hint is None:
        return Lookup("not_catalogued", None)
    if authority is None:
        return Lookup("awaiting_owner_review", hint)
    try:
        record = authority.resolve(hint.binding)
    except Exception:
        # Closed, no raw storage/provider error or misleading approval.
        return Lookup("authority_unavailable", hint)
    if record is None:
        return Lookup("awaiting_owner_review", hint)
    if (
        type(record) is not OwnerReview or type(record.binding) is not ReviewBinding
        or record.binding != hint.binding
        or record.owner_reviewed is not True or record.source_verified is not True
        or not _visible(record.review_id) or not _sha(record.source_proof_sha256)
        or not _sha(record.manifest_sha256)
        or not _shape_valid(hint, record.shape)
        or record.manifest_sha256 != manifest_digest(hint.binding, record.shape)
    ):
        return Lookup("rejected_review", hint)
    example = {
        "gs1": record.shape.choice.compulsory_group_ids,
        "essay": ("Q1", "Q5"),
        "sociology-ii": ("Q1", "Q5", "Q2", "Q3", "Q6"),
    }[hint.format]
    if not _selection_valid(hint, record.shape, example):
        return Lookup("rejected_review", hint)
    return Lookup("historical_reviewed_shape", hint, record.shape, record.review_id)
