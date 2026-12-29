"""Assemble unseen, source-linked practice items under explicit paper constraints.

Pure selection of a bank, not an LLM, prediction engine, real-exam score or
authenticator. This layer does not resolve source claims or authenticate review receipts.
All outputs remain structural previews until a trusted resolver exists.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import islice

from jarvis.forecast.blueprints import BlueprintStatus, Kind, PaperSpec, SectionSpec, SourceRef

_BANK_LIMIT = 2_000
_HISTORY_LIMIT = 5_000
_PRINTED_QUESTION_LABEL = re.compile(
    r"^(?:(?:q(?:uestion)?\.?|प्रश्न)\s*\d{1,3}[.):\-]\s*|\d{1,3}[.)-](?:\s+|$))",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class AnswerKey:
    option_index: int
    explanation: str
    review_ref: SourceRef | None = None


@dataclass(frozen=True, slots=True)
class RubricPoint:
    criterion: str
    marks: int | Fraction


@dataclass(frozen=True, slots=True)
class Rubric:
    points: tuple[RubricPoint, ...]
    review_ref: SourceRef | None = None

    def __post_init__(self) -> None:
        if type(self.points) is not tuple or not all(isinstance(point, RubricPoint) for point in self.points):
            raise ValueError("Rubric points must be an immutable tuple.")


@dataclass(frozen=True, slots=True)
class Item:
    id: str
    concept_id: str
    paper_id: str
    section_id: str
    kind: Kind
    source_refs: tuple[SourceRef, ...]
    stem: str
    options: tuple[str, ...]
    key_or_rubric: AnswerKey | Rubric
    origin: str
    family_id: str | None = None
    language: str = "en"
    optional_subject: str | None = None

    def __post_init__(self) -> None:
        if (
            type(self.options) is not tuple or not all(isinstance(option, str) for option in self.options)
            or type(self.source_refs) is not tuple
            or not all(isinstance(ref, SourceRef) for ref in self.source_refs)
        ):
            raise ValueError("Options and source references must be immutable tuples.")


@dataclass(frozen=True, slots=True)
class SectionPlan:
    spec: SectionSpec
    items: tuple[Item, ...]


@dataclass(frozen=True, slots=True)
class Shortage:
    section_id: str
    required: int
    available: int

    @property
    def missing(self) -> int:
        return self.required - self.available


@dataclass(frozen=True, slots=True)
class PaperPlan:
    paper_id: str
    version: str
    sections: tuple[SectionPlan, ...]
    shortages: tuple[Shortage, ...]
    reason: str | None
    total_marks: Fraction
    attempt_count: int
    duration_minutes: int | None
    fixture: bool
    blueprint_status: BlueprintStatus
    # Structural selection cannot authenticate source text, keys, rubrics or
    # their alleged review receipts. These are deliberately not constructor
    # arguments, even when every supplied reference happens to be non-empty.
    scoreable: bool = field(init=False, default=False)
    grounding_verified: bool = field(init=False, default=False)

    @property
    def structural_complete(self) -> bool:
        return not self.shortages

    @property
    def complete(self) -> bool:
        """Fixture or exact repository template filled; not evidence validation."""
        return self.structural_complete and self.reason is None


def _canonical(text: str) -> str:
    chars = unicodedata.normalize("NFKC", text).casefold()
    return " ".join("".join(
        c if unicodedata.category(c)[0] in "LMN" else " " for c in chars
    ).split())


def _stem_canonical(text: str) -> str:
    """Ignore explicit printed labels and apostrophe typography for freshness only.

    Do not use for concepts/families/options, where numbers/punctuation may
    carry identity. Preserve four-digit years, decimal quantities and
    ambiguous unpunctuated leading numerals.
    """
    value = unicodedata.normalize("NFKC", text).strip()
    value = _PRINTED_QUESTION_LABEL.sub("", value, count=1)
    return _canonical(value.replace("’", "'").replace("'", ""))


def _words(text: str, limit: int) -> bool:
    return isinstance(text, str) and 0 < len(text) <= limit and bool(_canonical(text))


def _near(left: frozenset[str], right: frozenset[str]) -> bool:
    """Conservative surface overlap; use bank-supplied family IDs for paraphrases."""
    short, long = sorted((len(left), len(right)))
    if short < 6 or short * 10 < long * 9:
        return False
    shared = len(left & right)
    return shared * 10 >= 9 * (short + long - shared)


def _valid_item(item: Item, spec: PaperSpec, section: SectionSpec) -> bool:
    if (
        not isinstance(item.id, str) or not item.id.startswith("practice:") or len(item.id) <= 9
        or item.origin != "generated" or item.paper_id != spec.id or item.section_id != section.id
        or item.kind != section.kind or item.language != spec.language
        or item.optional_subject != spec.optional_subject
        or not _words(item.concept_id, 256) or not _words(item.stem, 20_000)
        or not _stem_canonical(item.stem)
        or (item.family_id is None and not spec.fixture)
        or (item.family_id is not None and not _words(item.family_id, 256))
        or not item.source_refs or not all(isinstance(r, SourceRef) for r in item.source_refs)
    ):
        return False
    key = item.key_or_rubric
    if isinstance(key, AnswerKey) and section.kind == "mcq":
        return (
            len(item.options) == 4 and all(_words(option, 5000) for option in item.options)
            and len({_canonical(option) for option in item.options}) == 4
            and type(key.option_index) is int and 0 <= key.option_index < 4
            and _words(key.explanation, 10_000)
        )
    if isinstance(key, Rubric) and section.kind == "written":
        return (
            not item.options and bool(key.points)
            and all(
                isinstance(p, RubricPoint) and _words(p.criterion, 5000)
                and type(p.marks) in (int, Fraction) and p.marks > 0 for p in key.points
            )
            and len({_canonical(p.criterion) for p in key.points}) == len(key.points)
            and sum(p.marks for p in key.points) == section.marks
        )
    return False


def _duplicate_groups(items: list[Item], canonical: list[str], *, distinct_concepts: bool) -> list[int]:
    # Dedupe across ALL sections. Merge overlapping family/stem groups
    # conservatively so a dup cannot slip through by switching sections.
    parents = list(range(len(items)))

    def root(index: int) -> int:
        while index != parents[index]:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    def join(left: int, right: int) -> None:
        a, b = sorted((root(left), root(right)))
        parents[b] = a

    family: dict[str, int] = {}
    concept: dict[str, int] = {}
    exact: dict[str, int] = {}
    tokens = [frozenset(s.split()) for s in canonical]
    index: dict[str, list[int]] = defaultdict(list)
    for i, item in enumerate(items):
        if item.family_id is not None:
            join(i, family.setdefault(_canonical(item.family_id), i))
        if distinct_concepts:
            # An untrusted author may label paraphrases as different families.
            # Until family labels are authenticated, allow at most one item
            # per supplied canonical concept ID in non-fixture papers.
            join(i, concept.setdefault(_canonical(item.concept_id), i))
        join(i, exact.setdefault(canonical[i], i))
        words = tokens[i]
        if len(words) >= 6:
            # A similar stem necessarily shares tokens; avoid indexing empty or
            # tiny prompts, and only compare each pair once.
            candidates = {j for word in words for j in index[word]}
            for j in candidates:
                if root(i) != root(j) and _near(words, tokens[j]):
                    join(i, j)
            for word in words:
                index[word].append(i)
    return [root(i) for i in range(len(items))]


def _bounded(values: Iterable[str], limit: int) -> tuple[str, ...]:
    result = tuple(islice(values, limit + 1))
    if len(result) > limit or not all(isinstance(v, str) for v in result):
        raise ValueError("Use a bounded history or ranking of string identifiers.")
    return result


def assemble(
    spec: PaperSpec,
    bank: Iterable[Item],
    *,
    ranked_theme_ids: Iterable[str] = (),
    seen_concepts: Iterable[str] = (),
    seed: int = 0,
    seen_families: Iterable[str] = (),
    seen_stems: Iterable[str] = (),
    seen_item_ids: Iterable[str] = (),
) -> PaperPlan:
    """Fit section counts with seeded, globally distinct prompt families.

    Preserve the fixed exam-shaped blueprint; learner weakness drills belong
    in a separate practice mode. The caller maintains the exposure history.
    Equal-priority choices vary by seed. Missing slots never substitute
    official material. A full structural preview never yields a scoreable
    paper, regardless of caller-provided review references. Semantic
    equivalence beyond supplied concept/family labels and surface similarity
    is not proven.
    """
    if type(seed) is not int or not -(2 ** 63) <= seed < 2 ** 63:
        raise ValueError("Seed must be a signed 64-bit integer.")
    submitted = list(islice(bank, _BANK_LIMIT + 1))
    if len(submitted) > _BANK_LIMIT:
        raise ValueError("Provide a bounded candidate bank.")
    concepts = {_canonical(s) for s in _bounded(seen_concepts, _HISTORY_LIMIT)}
    families = {_canonical(s) for s in _bounded(seen_families, _HISTORY_LIMIT)}
    previous_ids = set(_bounded(seen_item_ids, _HISTORY_LIMIT))
    history = {_stem_canonical(s) for s in _bounded(seen_stems, _HISTORY_LIMIT) if _words(s, 20_000)}
    history.discard("")
    history_words = [frozenset(s.split()) for s in history]
    by_history_token: dict[str, set[int]] = defaultdict(set)
    for i, tokens in enumerate(history_words):
        if len(tokens) >= 6:
            for token in tokens:
                by_history_token[token].add(i)

    def stem_seen(stem: str) -> bool:
        if stem in history:
            return True
        words = frozenset(stem.split())
        if len(words) < 6:
            return False
        hits = {i for token in words for i in by_history_token.get(token, ())}
        return any(_near(words, history_words[i]) for i in hits)
    ranks: dict[str, int] = {}
    for i, theme in enumerate(_bounded(ranked_theme_ids, _HISTORY_LIMIT)):
        ranks.setdefault(theme, i)
    sections = {s.id: s for s in spec.sections}
    counts = Counter(x.id for x in submitted if isinstance(x, Item) and isinstance(x.id, str))
    items = sorted((
        x for x in submitted if isinstance(x, Item) and isinstance(x.id, str)
        and counts[x.id] == 1 and isinstance(x.section_id, str) and x.section_id in sections
        and _valid_item(x, spec, sections[x.section_id])
    ), key=lambda item: item.id)
    stems = [_stem_canonical(x.stem) for x in items]
    groups = _duplicate_groups(items, stems, distinct_concepts=not spec.fixture)
    blocked = {
        group for item, stem, group in zip(items, stems, groups, strict=True)
        if (
            item.id in previous_ids or _canonical(item.concept_id) in concepts
            or (item.family_id is not None and _canonical(item.family_id) in families)
            or stem_seen(stem)
        )
    }

    def priority(item: Item) -> tuple[int, bytes, str]:
        rand = hashlib.sha256(f"{seed}\0{item.id}".encode()).digest()
        return (ranks.get(item.concept_id, len(ranks)), rand, item.id)

    candidates: dict[str, dict[int, Item]] = defaultdict(dict)
    for item, group in sorted(zip(items, groups, strict=True), key=lambda pair: priority(pair[0])):
        if group not in blocked:
            candidates[item.section_id].setdefault(group, item)

    slots = [s.id for s in spec.sections for _ in range(s.present)]
    assigned: dict[int, int] = {}  # family -> slot
    slot_group: dict[int, int] = {}

    def fit(slot: int, visited: set[int]) -> bool:
        # First select a free family. If none is free, find an augmenting path
        # so an early section cannot exhaust compatible families for another.
        options = candidates[slots[slot]]
        for group in options:
            if group not in assigned and group not in visited:
                assigned[group] = slot
                slot_group[slot] = group
                return True
        for group in options:
            if group in visited:
                continue
            visited.add(group)
            if fit(assigned[group], visited):
                assigned[group] = slot
                slot_group[slot] = group
                return True
        return False

    for slot in range(len(slots)):
        fit(slot, set())
    selected: dict[str, list[Item]] = defaultdict(list)
    for slot, section_id in enumerate(slots):
        if slot in slot_group:
            selected[section_id].append(candidates[section_id][slot_group[slot]])
    plans = tuple(SectionPlan(s, tuple(selected[s.id])) for s in spec.sections)
    shortages = tuple(Shortage(p.spec.id, p.spec.present, len(p.items))
                      for p in plans if len(p.items) != p.spec.present)
    blueprint_status = spec.blueprint_status
    if blueprint_status == "unverified_custom":
        reason = "unverified_custom_blueprint"
    else:
        reason = "insufficient_unique_candidate_items" if shortages else None
    return PaperPlan(
        spec.id, spec.version, plans, shortages, reason,
        spec.total_marks, spec.attempt_count, spec.duration_minutes, spec.fixture, blueprint_status,
    )
