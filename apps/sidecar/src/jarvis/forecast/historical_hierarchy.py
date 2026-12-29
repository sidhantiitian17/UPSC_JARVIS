"""Experimental historical hierarchy validator. No approved historical paper or scoring.

Only the app-owned trusted authority can establish source and owner review.
Registry integration, actual edition data and source authentication remain absent.
All marks in tests are fictional; no official marks or shapes are inferred.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass, field

from jarvis.forecast.blueprints import PAPER_IDS

_MAX_NODES = 256
_MAX_DEPTH = 10
_MAX_CHILDREN = 32
_ID = re.compile(r"[A-Za-z0-9_.:-]{1,96}")
_SHA = re.compile(r"[a-f0-9]{64}")


def _id(value):
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def _sha(value):
    return isinstance(value, str) and _SHA.fullmatch(value) is not None


def _int(value, low, high):
    return type(value) is int and low <= value <= high


@dataclass(frozen=True, slots=True)
class Edition:
    year: int
    paper_id: str
    language: str
    optional_subject: str | None
    source_sha256: str
    audit_sha256: str
    page_count: int


@dataclass(frozen=True, slots=True)
class Locator:
    page: int
    language: str
    # Exact normalized integer coordinates, with a 1,000,000-unit page size.
    bbox: tuple[int, int, int, int]


@dataclass(frozen=True, slots=True)
class Node:
    id: str
    order: int
    kind: str
    locators: tuple[Locator, ...]
    children: tuple[Node, ...] = ()
    min_selected: int = 0
    max_selected: int = 0
    compulsory: tuple[str, ...] = ()
    marks: int | None = None
    word_min: int | None = None
    word_max: int | None = None
    # For explicit translation tasks only; no language inferred from geometry.
    translation: tuple[str, str] | None = None


@dataclass(frozen=True, slots=True)
class PaperTree:
    edition: Edition
    instructions: tuple[Locator, ...]
    total_marks: int
    root: Node


@dataclass(frozen=True, slots=True)
class Review:
    edition: Edition
    epoch: str
    digest: str
    owner_reviewed: bool
    source_verified: bool


@dataclass(frozen=True, slots=True)
class HierarchyPreview:
    reason: str
    tree: PaperTree | None = None
    preview_only: bool = field(init=False, default=True)
    scoreable: bool = field(init=False, default=False)
    grounding_verified: bool = field(init=False, default=False)

    @property
    def valid(self) -> bool:
        return self.tree is not None and self.reason == "reviewed_shape_only"

    def permits(self, selected: tuple[str, ...]) -> bool:
        if not self.valid or self.tree is None:
            return False
        if type(selected) is not tuple or not all(_id(x) for x in selected):
            return False
        ids = set(selected)
        if len(ids) != len(selected):
            return False
        ok, consumed = _selection(self.tree.root, ids)
        return ok and consumed == ids


def tree_digest(tree: PaperTree) -> str:
    """Consistency digest, never independent authority or source authenticity."""
    payload = json.dumps(["historical-hierarchy-v1", asdict(tree)], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def _edition_valid(edition):
    return (
        type(edition) is Edition
        and _int(edition.year, 1950, 2100)
        and isinstance(edition.paper_id, str) and edition.paper_id in PAPER_IDS
        and edition.paper_id.startswith("mains_")
        and _id(edition.language)
        and edition.paper_id.startswith("mains_optional") == (edition.optional_subject is not None)
        and (edition.optional_subject is None or _id(edition.optional_subject))
        and (edition.paper_id != "mains_qualifying_english" or edition.language == "en")
        and (edition.paper_id != "mains_qualifying_language" or edition.language != "en")
        and _sha(edition.source_sha256) and _sha(edition.audit_sha256)
        and _int(edition.page_count, 1, 1024)
    )


def _locators_valid(locators, edition, translation=None):
    if type(locators) is not tuple or not 1 <= len(locators) <= 64:
        return False
    languages = {edition.language}
    if translation is not None:
        if (
            type(translation) is not tuple or len(translation) != 2
            or not all(_id(v) for v in translation) or translation[0] == translation[1]
            or edition.language not in translation
            or not edition.paper_id.startswith("mains_qualifying_")
        ):
            return False
        languages.update(translation)
    pages = []
    for loc in locators:
        if (
            type(loc) is not Locator or not _int(loc.page, 1, edition.page_count)
            or not _id(loc.language) or loc.language not in languages
            or type(loc.bbox) is not tuple or len(loc.bbox) != 4
            or not all(_int(v, 0, 1_000_000) for v in loc.bbox)
            or loc.bbox[0] >= loc.bbox[2] or loc.bbox[1] >= loc.bbox[3]
        ):
            return False
        pages.append(loc.page)
    if translation is not None and {loc.language for loc in locators} != languages:
        return False
    return (
        pages == sorted(pages)
        and set(pages) == set(range(pages[0], pages[-1] + 1))
        and len(set(locators)) == len(locators)
    )


def _bounds(node, edition, seen, leaf_spans, depth=0):
    if (
        depth > _MAX_DEPTH or len(seen) >= _MAX_NODES or type(node) is not Node
        or not _id(node.id) or node.id in seen or not _int(node.order, 1, _MAX_CHILDREN)
        or node.kind not in ("paper", "section", "group", "or", "leaf")
        or (node.kind == "paper") != (depth == 0)
        or not _locators_valid(node.locators, edition, node.translation)
        or type(node.children) is not tuple or type(node.compulsory) is not tuple
    ):
        raise ValueError("invalid_node")
    seen.add(node.id)
    if node.kind == "leaf":
        if (
            node.children or node.compulsory
            or not _int(node.min_selected, 0, 0) or not _int(node.max_selected, 0, 0)
            or not _int(node.marks, 1, 1000)
            or not _int(node.word_min, 0, 5000) or not _int(node.word_max, 1, 5000)
            or node.word_min > node.word_max or leaf_spans.intersection(node.locators)
        ):
            raise ValueError("invalid_leaf")
        leaf_spans.update(node.locators)
        return node.marks, node.marks

    if (
        node.marks is not None or node.word_min is not None or node.word_max is not None
        or node.translation is not None or not 1 <= len(node.children) <= _MAX_CHILDREN
        or not _int(node.min_selected, 1, len(node.children))
        or not _int(node.max_selected, node.min_selected, len(node.children))
        or not all(type(child) is Node for child in node.children)
        or tuple(child.order for child in node.children) != tuple(range(1, len(node.children) + 1))
        or not all(_id(x) for x in node.compulsory)
        or len(set(node.compulsory)) != len(node.compulsory)
        or len(node.compulsory) > node.min_selected
        or node.kind == "or" and (node.min_selected != 1 or node.max_selected != 1 or node.compulsory)
    ):
        raise ValueError("invalid_choices")
    bounds = {}
    for child in node.children:
        bounds[child.id] = _bounds(child, edition, seen, leaf_spans, depth + 1)
    required = set(node.compulsory)
    if not required <= bounds.keys():
        raise ValueError("unknown_compulsory")
    remaining = {key: val for key, val in bounds.items() if key not in required}
    # All leaf marks are positive. Extremes suffice; no exponential enumeration.
    low = sum(bounds[k][0] for k in required)
    high = sum(bounds[k][1] for k in required)
    low += sum(sorted(v[0] for v in remaining.values())[:node.min_selected - len(required)])
    high += sum(sorted((v[1] for v in remaining.values()), reverse=True)[:node.max_selected - len(required)])
    return low, high


def _selection(node, selected):
    if node.kind == "leaf":
        return node.id in selected, {node.id} if node.id in selected else set()
    used, chosen = set(), set()
    for child in node.children:
        ok, consumed = _selection(child, selected)
        if consumed:
            used.update(consumed)
            if not ok:
                return False, used
            chosen.add(child.id)
    return (
        set(node.compulsory) <= chosen and node.min_selected <= len(chosen) <= node.max_selected,
        used,
    )


def preview(tree: PaperTree, *, current_epoch: str, resolve=None) -> HierarchyPreview:
    """Trusted host-only resolver and epoch, no request/browser input as authority."""
    try:
        if (
            type(tree) is not PaperTree or not _edition_valid(tree.edition)
            or not _locators_valid(tree.instructions, tree.edition)
            or not _int(tree.total_marks, 1, 1000)
            or type(tree.root) is not Node or tree.root.order != 1
            or tree.root.locators != tree.instructions
        ):
            return HierarchyPreview("invalid_tree")
        low, high = _bounds(tree.root, tree.edition, set(), set())
        if low != high or low != tree.total_marks:
            return HierarchyPreview("ambiguous_or_wrong_marks")
        if not _id(current_epoch) or not callable(resolve):
            return HierarchyPreview("authority_unavailable")
        review = resolve()
        if (
            type(review) is not Review or review.edition != tree.edition or review.epoch != current_epoch
            or review.owner_reviewed is not True or review.source_verified is not True
            or review.digest != tree_digest(tree)
        ):
            return HierarchyPreview("authority_mismatch")
        return HierarchyPreview("reviewed_shape_only", tree)
    except Exception:
        # Invalid metadata, unresolved authority, and unexpected resolver failures all abstain.
        return HierarchyPreview("invalid_or_unavailable")
