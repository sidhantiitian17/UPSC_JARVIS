"""Local-only repeated practice selection, not a forecast or an official paper.

The caller supplies a fixed blueprint and explicit practice category targets.
Category assignments are descriptive hints, not independently verified facts.
Nothing here stores learner data, generates content, resolves source claims,
or enables scoring. Exact/near repetition checks reuse the existing assembler;
semantic paraphrase detection beyond supplied IDs remains unproven.
"""
from __future__ import annotations

import hashlib
import math
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from itertools import islice

from jarvis.forecast.blueprints import PaperSpec
from jarvis.forecast.paper import (
    Item,
    PaperPlan,
    SectionPlan,
    _canonical,
    _duplicate_groups,
    _near,
    _stem_canonical,
    _valid_item,
    assemble,
)

_MAX_BANK = 2_000
_MAX_HISTORY = 5_000
_MAX_SETS = 32


def _identifier(value: str, limit: int = 256) -> bool:
    return isinstance(value, str) and 0 < len(value) <= limit and bool(_canonical(value))


@dataclass(frozen=True, slots=True)
class CategoryQuota:
    section_id: str
    category: str
    count: int

    def __post_init__(self) -> None:
        if not _identifier(self.section_id) or not _identifier(self.category):
            raise ValueError("A practice quota needs section and category identities.")
        if type(self.count) is not int or not 1 <= self.count <= 512:
            raise ValueError("Practice quota count must be positive and bounded.")


@dataclass(frozen=True, slots=True)
class CategoryShortage:
    section_id: str
    category: str | None
    required: int
    available: int

    @property
    def missing(self) -> int:
        return self.required - self.available


@dataclass(frozen=True, slots=True)
class ExposureLedger:
    """Immutable caller-local history; keep it private and do not export it.

    No implicit expiry or rotation. A new exposure ledger means an intentional
    new practice cycle; callers should retain it for continuity, never upload it.
    """
    ids: tuple[str, ...] = field(default=(), repr=False)
    concepts: tuple[str, ...] = field(default=(), repr=False)
    families: tuple[str, ...] = field(default=(), repr=False)
    stems: tuple[str, ...] = field(default=(), repr=False)

    def __post_init__(self) -> None:
        columns = (self.ids, self.concepts, self.families, self.stems)
        if not all(type(c) is tuple for c in columns) or len({len(c) for c in columns}) != 1:
            raise ValueError("Exposure history must contain complete immutable rows.")
        if len(self.ids) > _MAX_HISTORY or len(set(self.ids)) != len(self.ids):
            raise ValueError("Exposure history is bounded and item IDs must be unique.")
        if (
            not all(_identifier(v, 20_000) for v in self.ids)
            or not all(_identifier(v) for v in self.concepts)
            or not all(v == "" or _identifier(v) for v in self.families)
            or not all(_identifier(v, 20_000) for v in self.stems)
        ):
            raise ValueError("Invalid exposure history.")

    def _append(self, items: tuple[Item, ...]) -> ExposureLedger:
        return ExposureLedger(
            self.ids + tuple(i.id for i in items),
            self.concepts + tuple(i.concept_id for i in items),
            self.families + tuple(i.family_id or "" for i in items),
            self.stems + tuple(_stem_canonical(i.stem) for i in items),
        )


@dataclass(frozen=True, slots=True)
class Schedule:
    papers: tuple[PaperPlan, ...]
    ledger: ExposureLedger
    shortages: tuple[CategoryShortage, ...]
    stop_reason: str | None


def mastery_priority(mastery: Iterable[tuple[str, float]]) -> tuple[str, ...]:
    """Separate targeted drill helper: weakest finite [0,1] estimates first.

    The balanced scheduler has no mastery parameter; use this ordering
    in a separate targeted drill, not as an exam-shaped mock ranking. No measurement of mastery is implied.
    """
    rows = tuple(islice(mastery, _MAX_HISTORY + 1))
    if len(rows) > _MAX_HISTORY:
        raise ValueError("Mastery inputs must be bounded.")
    for theme, score in rows:
        if (
            not _identifier(theme) or type(score) not in (int, float)
            or not math.isfinite(score) or not 0 <= score <= 1
        ):
            raise ValueError("Expected a theme and a finite mastery estimate in [0,1].")
    if len({_canonical(t) for t, _ in rows}) != len(rows):
        raise ValueError("Mastery theme IDs must be unique.")
    return tuple(t for t, _ in sorted(rows, key=lambda r: (r[1], _canonical(r[0]))))


def _blocked_groups(
    items: list[Item], stems: list[str], groups: list[int], ledger: ExposureLedger,
) -> set[int]:
    """Mirror assemble's exposure checks before removing category-ineligible bridges."""
    ids = set(ledger.ids)
    concepts = {_canonical(c) for c in ledger.concepts}
    families = {_canonical(f) for f in ledger.families if f}
    history = {_stem_canonical(stem) for stem in ledger.stems}
    history.discard("")
    history_words = [frozenset(stem.split()) for stem in sorted(history)]
    by_word: dict[str, set[int]] = defaultdict(set)
    for index, words in enumerate(history_words):
        if len(words) >= 6:
            for word in words:
                by_word[word].add(index)

    def seen_stem(stem: str) -> bool:
        if stem in history:
            return True
        words = frozenset(stem.split())
        if len(words) < 6:
            return False
        hits = {index for word in words for index in by_word.get(word, ())}
        return any(_near(words, history_words[index]) for index in hits)

    return {
        group for item, stem, group in zip(items, stems, groups, strict=True)
        if item.id in ids or _canonical(item.concept_id) in concepts
        or (item.family_id is not None and _canonical(item.family_id) in families)
        or seen_stem(stem)
    }


_EMPTY_LEDGER = ExposureLedger()


def schedule(
    spec: PaperSpec,
    bank: Iterable[Item],
    *,
    quotas: Iterable[CategoryQuota] = (),
    categories: Iterable[tuple[str, str]] = (),
    ledger: ExposureLedger = _EMPTY_LEDGER,
    count: int = 1,
    seed: int = 0,
    ranked_theme_ids: Iterable[str] = (),
) -> Schedule:
    """Return only complete structural previews and prospective exposure ledger.

    Caller must retain returned ledger after accepting displayed sets;
    rejected/partial sets do not advance it. Category shortage never
    auto-substitutes another category. It is the allocation shortage, not
    a claim about total source/question coverage. All counts are practice
    policies, not UPSC subject-quota claims.
    """
    if type(count) is not int or not 1 <= count <= _MAX_SETS:
        raise ValueError("Select a bounded number of practice sets.")
    if type(seed) is not int or not -(2 ** 63) <= seed < 2 ** 63:
        raise ValueError("Seed must be a signed 64-bit integer.")
    if not isinstance(ledger, ExposureLedger):
        raise ValueError("Use an immutable exposure ledger.")
    submitted = tuple(islice(bank, _MAX_BANK + 1))
    if len(submitted) > _MAX_BANK:
        raise ValueError("Provide a bounded candidate bank.")
    ranks = tuple(islice(ranked_theme_ids, _MAX_HISTORY + 1))
    if len(ranks) > _MAX_HISTORY or not all(isinstance(t, str) for t in ranks):
        raise ValueError("Ranking must be bounded theme IDs.")
    quota_rows = tuple(islice(quotas, 513))
    if len(quota_rows) > 512 or not all(isinstance(q, CategoryQuota) for q in quota_rows):
        raise ValueError("Provide bounded practice quotas.")
    sections = {s.id: s for s in spec.sections}
    by_section: dict[str, dict[str, CategoryQuota]] = defaultdict(dict)
    for q in quota_rows:
        cat = _canonical(q.category)
        if q.section_id not in sections or cat in by_section[q.section_id]:
            raise ValueError("Quota section is unknown or category duplicated.")
        by_section[q.section_id][cat] = q
    for sid, qmap in by_section.items():
        if sum(q.count for q in qmap.values()) != sections[sid].present:
            raise ValueError("Category counts must exactly partition presented section slots.")
    category_rows = tuple(islice(categories, _MAX_BANK + 1))
    if len(category_rows) > _MAX_BANK:
        raise ValueError("Provide bounded candidate categories.")
    category_map: dict[str, str] = {}
    for iid, category in category_rows:
        if not _identifier(iid, 20_000) or not _identifier(category) or iid in category_map:
            raise ValueError("Each candidate has one unique category assignment.")
        category_map[iid] = _canonical(category)

    if spec.blueprint_status == "unverified_custom":
        return Schedule((), ledger, (), "unverified_custom_blueprint")
    # Virtual slots refine only selection counts. All externally visible
    # specs/items/marks/attempt choices are restored from originals.
    virtual = []
    mapping: dict[str, tuple[str, str | None]] = {}
    lookup: dict[tuple[str, str | None], str] = {}
    for section in spec.sections:
        rows = by_section.get(section.id)
        counts = [(cat, q.count) for cat, q in sorted(rows.items())] if rows else [(None, section.present)]
        for cat, quantity in counts:
            vid = f"practice-slot-{len(virtual)}"
            virtual.append(replace(section, id=vid, present=quantity, attempt=quantity, max_attempt=None))
            mapping[vid] = (section.id, cat)
            lookup[(section.id, cat)] = vid
    internal_spec = replace(spec, sections=tuple(virtual), required_attempts=None)
    # Resolve duplicate equivalence over ALL valid original candidates.
    # Removing category-ineligible candidates first can destroy transitive
    # bridges (e.g. an exposed family linked to a new alias by an exact stem).
    id_counts = Counter(i.id for i in submitted if isinstance(i, Item) and isinstance(i.id, str))
    valid = sorted((
        item for item in submitted
        if isinstance(item, Item) and _identifier(item.id, 20_000) and id_counts[item.id] == 1
        and isinstance(item.section_id, str) and item.section_id in sections
        and _valid_item(item, spec, sections[item.section_id])
    ), key=lambda item: item.id)
    stems = [_stem_canonical(i.stem) for i in valid]
    groups = _duplicate_groups(valid, stems, distinct_concepts=not spec.fixture)
    originals: dict[str, Item] = {}
    projected: list[tuple[Item, int]] = []
    for item, group in zip(valid, groups, strict=True):
        cat = category_map.get(item.id) if item.section_id in by_section else None
        if item.section_id in by_section and cat is None:
            continue
        vid = lookup.get((item.section_id, cat))
        if vid is not None:
            originals[item.id] = item
            # Internal synthetic group labels preserve the complete valid-bank
            # equivalence relation. Never expose these labels as source IDs.
            projected.append((replace(item, section_id=vid, family_id=f"schedule-group-{group}"), group))

    plans: list[PaperPlan] = []
    for _ in range(count):
        if len(ledger.ids) + spec.present_count > _MAX_HISTORY:
            return Schedule(tuple(plans), ledger, (), "exposure_history_capacity")
        set_seed = int.from_bytes(hashlib.sha256(
            f"{seed}\0{len(ledger.ids)}".encode()
        ).digest()[:8], "big", signed=True)
        blocked = _blocked_groups(valid, stems, groups, ledger)
        plan = assemble(
            internal_spec, (item for item, group in projected if group not in blocked),
            seed=set_seed, ranked_theme_ids=ranks,
        )
        if not plan.structural_complete:
            shortage_rows = []
            for s in plan.shortages:
                sid, cat = mapping[s.section_id]
                label = by_section[sid][cat].category if cat is not None else None
                shortage_rows.append(CategoryShortage(sid, label, s.required, s.available))
            return Schedule(tuple(plans), ledger, tuple(shortage_rows), "candidate_exhausted")
        selected: dict[str, list[Item]] = defaultdict(list)
        for section in plan.sections:
            for item in section.items:
                original = originals[item.id]
                selected[original.section_id].append(original)
        # Mix categories without exposing an item-position category pattern.
        restored = tuple(SectionPlan(s, tuple(sorted(selected[s.id], key=lambda item: (
            hashlib.sha256(f"{set_seed}\0position\0{item.id}".encode()).digest(), item.id,
        )))) for s in spec.sections)
        visible = PaperPlan(
            spec.id, spec.version, restored, (), None, spec.total_marks, spec.attempt_count,
            spec.duration_minutes, spec.fixture, spec.blueprint_status,
        )
        plans.append(visible)
        ledger = ledger._append(tuple(i for s in restored for i in s.items))
    return Schedule(tuple(plans), ledger, (), None)
