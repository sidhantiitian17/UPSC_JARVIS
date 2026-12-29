"""Offline, owner-supplied gold manifests for the decision bake-off.

A human_verified manifest is an attestation, not proof of reviewer identity,
independence, copyright permission, or external model training provenance.
Never include the input manifest or individual fingerprints in a public report.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from pathlib import Path
from types import MappingProxyType

MAX_JSON_BYTES = 32 * 1024 * 1024
MAX_ITEMS = 20_000
_ID = re.compile(r"[a-z0-9][a-z0-9_.:-]{0,63}\Z")
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")

# Version 1 only evaluates a bounded subject-level and extreme-modifier
# classification. It does not claim microtheme or full trap-type coverage.
CLASS_ROSTER: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {
        "syllabus_node": ("polity", "economy", "history", "geography", "environment", "science_tech"),
        "grounded": ("supported", "unsupported"),
        "upsc_relevance": ("0", "1", "2", "3", "4"),
        "directive": (
            "critically examine",
            "critically analyse",
            "critically evaluate",
            "critically discuss",
            "discuss",
            "comment",
            "evaluate",
            "assess",
            "examine",
            "analyse",
            "explain",
            "elucidate",
            "justify",
            "illustrate",
            "substantiate",
            "compare and contrast",
            "compare",
            "contrast",
            "differentiate",
            "distinguish",
            "describe",
            "enumerate",
            "no_directive",
        ),
        "trap_flag": ("extreme_modifier", "no_extreme_modifier"),
    }
)


HEAD_INPUT_FIELDS: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {
        "syllabus_node": ("prompt",),
        "grounded": ("prompt", "quote", "answer"),
        "upsc_relevance": ("prompt", "topic"),
        "directive": ("prompt",),
        "trap_flag": ("prompt",),
    }
)


def project_inputs(head: str, inputs: GoldInputs) -> dict[str, str]:
    """Exactly the fields used by a head, including no irrelevant label-bearing metadata."""
    return {key: getattr(inputs, key) for key in HEAD_INPUT_FIELDS[head]}


class ManifestError(ValueError):
    """A bounded diagnostic that never interpolates supplied text or paths."""


@dataclass(frozen=True, slots=True)
class GoldInputs:
    prompt: str = field(repr=False)
    topic: str = field(default="", repr=False)
    quote: str = field(default="", repr=False)
    answer: str = field(default="", repr=False)


@dataclass(frozen=True, slots=True)
class GoldItem:
    item_id: str
    group_id: str
    source_fingerprint: str
    content_fingerprint: str
    split: str
    head: str
    gold_label: str
    reviewer_ids: tuple[str, ...] = field(repr=False)
    inputs: GoldInputs = field(repr=False)


@dataclass(frozen=True, slots=True)
class GoldManifest:
    digest: str
    evidence_kind: str
    items: tuple[GoldItem, ...] = field(repr=False)

    @property
    def class_roster(self) -> Mapping[str, tuple[str, ...]]:
        return CLASS_ROSTER

    @property
    def test_items(self) -> tuple[GoldItem, ...]:
        return tuple(item for item in self.items if item.split == "test")


def is_opaque_id(value: object) -> bool:
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def is_digest(value: object) -> bool:
    return isinstance(value, str) and _SHA256.fullmatch(value) is not None


def canonical_digest(value: object) -> str:
    raw = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ManifestError("duplicate JSON key")
        result[key] = value
    return result


def _reject_constant(_: str) -> None:
    raise ManifestError("invalid JSON number")


def read_local_json(path: str | Path) -> object:
    """Read one bounded regular local file, never a URL."""
    try:
        local_path = Path(path)
        if not local_path.is_file():
            raise ManifestError("expected a regular local JSON file")
        with local_path.open("rb") as stream:
            raw = stream.read(MAX_JSON_BYTES + 1)
    except (OSError, TypeError, ValueError):
        raise ManifestError("cannot read local JSON file") from None
    if len(raw) > MAX_JSON_BYTES:
        raise ManifestError("local JSON file exceeds size limit")
    try:
        return json.loads(
            raw.decode("utf-8"), object_pairs_hook=_unique_object, parse_constant=_reject_constant
        )
    except ManifestError:
        raise
    except (ValueError, RecursionError):
        raise ManifestError("invalid JSON file") from None


def _normalize(value: str) -> str:
    text = unicodedata.normalize("NFKC", value).casefold()
    # Remove format characters before punctuation/space tokenization; preserve
    # combining marks (e.g. Devanagari vowel signs) and non-ASCII letters.
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Cf")
    return " ".join("".join(ch if unicodedata.category(ch)[0] in "LMN" else " " for ch in text).split())


def _inputs(raw: object, head: str) -> GoldInputs:
    limits = {"prompt": 4000, "topic": 200, "quote": 4000, "answer": 1000}
    if not isinstance(raw, dict) or not set(raw) <= limits.keys() or "prompt" not in raw:
        raise ManifestError("invalid input fields")
    for key, value in raw.items():
        if not isinstance(value, str) or len(value) > limits[key]:
            raise ManifestError("invalid input length or type")
        try:
            value.encode("utf-8")
        except UnicodeError:
            raise ManifestError("invalid input encoding") from None
    inputs = GoldInputs(**raw)
    if not _normalize(inputs.prompt):
        raise ManifestError("empty question")
    if head == "syllabus_node" and inputs.topic.strip():
        raise ManifestError("syllabus classification must not include a supplied topic label")
    if head == "grounded" and not (inputs.quote.strip() and inputs.answer.strip()):
        raise ManifestError("grounding needs both source evidence and an answer")
    return inputs


def _claim_split(index: dict[str, str], identity: str, split: str) -> None:
    if index.setdefault(identity, split) != split:
        raise ManifestError("evidence identity crosses splits")


def parse_gold_manifest(raw: object) -> GoldManifest:
    if not isinstance(raw, dict) or raw.keys() != {"schema_version", "evidence_kind", "items"}:
        raise ManifestError("invalid manifest fields")
    if type(raw["schema_version"]) is not int or raw["schema_version"] != 1:
        raise ManifestError("unsupported gold schema")
    kind = raw["evidence_kind"]
    if kind not in ("synthetic", "human_verified"):
        raise ManifestError("invalid evidence kind")
    rows = raw["items"]
    if not isinstance(rows, list) or not 1 <= len(rows) <= MAX_ITEMS:
        raise ManifestError("invalid gold row count")
    keys = {
        "item_id",
        "group_id",
        "source_fingerprint",
        "split",
        "head",
        "gold_label",
        "reviewer_ids",
        "inputs",
    }
    group_splits: dict[str, str] = {}
    source_splits: dict[str, str] = {}
    question_splits: dict[str, str] = {}
    citation_splits: dict[str, str] = {}
    identities: dict[str, tuple[str, str, str, str]] = {}
    item_keys: set[tuple[str, str]] = set()
    example_keys: set[tuple[str, str]] = set()
    parsed: list[GoldItem] = []
    for row in rows:
        if not isinstance(row, dict) or row.keys() != keys:
            raise ManifestError("invalid gold row fields")
        item_id, group_id, source = row["item_id"], row["group_id"], row["source_fingerprint"]
        if not (is_opaque_id(item_id) and is_opaque_id(group_id) and is_digest(source)):
            raise ManifestError("invalid opaque identity or source fingerprint")
        split, head, label = row["split"], row["head"], row["gold_label"]
        if split not in ("train", "dev", "test"):
            raise ManifestError("invalid split")
        if not isinstance(head, str) or head not in CLASS_ROSTER or label not in CLASS_ROSTER[head]:
            raise ManifestError("label does not belong to a known head")
        reviewers = row["reviewer_ids"]
        if (
            not isinstance(reviewers, list)
            or len(reviewers) > 8
            or not all(is_opaque_id(reviewer) for reviewer in reviewers)
            or len(set(reviewers)) != len(reviewers)
        ):
            raise ManifestError("invalid reviewer provenance")
        if kind == "synthetic" and reviewers:
            raise ManifestError("synthetic rows cannot claim human verification")
        if kind == "human_verified" and split in ("dev", "test") and not reviewers:
            raise ManifestError("human evaluation rows require reviewer provenance")
        inputs = _inputs(row["inputs"], head)
        normalized = {k: _normalize(v) for k, v in project_inputs(head, inputs).items()}
        fingerprint = canonical_digest(normalized)
        question = canonical_digest(normalized["prompt"])
        for index, key in (
            (group_splits, group_id),
            (source_splits, source),
            (question_splits, question),
        ):
            _claim_split(index, key, split)
        if normalized.get("quote"):
            _claim_split(citation_splits, canonical_digest(normalized["quote"]), split)
        identity = (group_id, source, split, question)
        if identities.setdefault(item_id, identity) != identity:
            raise ManifestError("item changes identity across heads")
        item_key = (head, item_id)
        # Duplicate detection and external runner inputs share the same projection.
        example = fingerprint
        example_key = (head, example)
        if item_key in item_keys or example_key in example_keys:
            raise ManifestError("duplicate gold decision")
        item_keys.add(item_key)
        example_keys.add(example_key)
        parsed.append(
            GoldItem(
                item_id, group_id, source, fingerprint, split, head, label, tuple(sorted(reviewers)), inputs
            )
        )
    if not any(item.split == "test" for item in parsed):
        raise ManifestError("test split is empty")
    items = tuple(sorted(parsed, key=lambda item: (item.head, item.item_id)))
    payload = {
        "schema_version": 1,
        "evidence_kind": kind,
        "class_roster": dict(CLASS_ROSTER),
        "head_input_fields": dict(HEAD_INPUT_FIELDS),
        "items": [asdict(item) for item in items],
    }
    return GoldManifest(canonical_digest(payload), kind, items)


def count_evidence_groups(items: list[GoldItem]) -> int:
    """Conservatively collapse declared-group or source/question/passage aliases."""
    parent = list(range(len(items)))
    seen: dict[tuple[str, str], int] = {}

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for index, item in enumerate(items):
        keys = [
            ("group", item.group_id),
            ("source", item.source_fingerprint),
            ("question", _normalize(item.inputs.prompt)),
        ]
        quote = _normalize(project_inputs(item.head, item.inputs).get("quote", ""))
        if quote:
            keys.append(("quote", quote))
        for key in keys:
            other = seen.setdefault(key, index)
            parent[find(index)] = find(other)
    return len({find(index) for index in range(len(items))})


def load_gold_manifest(path: str | Path) -> GoldManifest:
    return parse_gold_manifest(read_local_json(path))
