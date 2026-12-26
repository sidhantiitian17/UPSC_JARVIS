"""Strict offline receipts, fixed-denominator metrics and review-only decisions."""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field

from brain.gold_manifest import GoldManifest, canonical_digest, count_evidence_groups, is_digest, is_opaque_id

ECE_BINS = 10
MIN_TEST_ITEMS = 300
MIN_TEST_GROUPS = 10
MIN_CLASS_SUPPORT = 5
_MODES = {
    "syllabus_node": "batch",
    "grounded": "interactive",
    "upsc_relevance": "batch",
    "directive": "interactive",
    "trap_flag": "interactive",
}


class ReceiptError(ValueError):
    """Safe to show; never contains raw receipt fields or a path."""


@dataclass(frozen=True, slots=True)
class Prediction:
    head: str
    item_id: str = field(repr=False)
    predicted_class: str | None
    confidence: float | None


@dataclass(frozen=True, slots=True)
class Resources:
    head: str
    mode: str
    platform: str
    execution: str
    device_id: str = field(repr=False)
    protocol_digest: str
    samples: int
    p95_ms: float | None
    max_ms: float | None
    throughput_per_second: float | None
    peak_ram_bytes: int
    disk_bytes: int
    training_seconds: float
    llm_calls: int

    def aggregate(self) -> dict:
        result = asdict(self)
        del result["device_id"]
        del result["protocol_digest"]
        result["provenance"] = "externally_recorded_not_independently_verified"
        return result


@dataclass(frozen=True, slots=True)
class RunReceipt:
    digest: str
    contender: str
    gold_digest: str
    fit_scope: str
    origin: str
    predictions: tuple[Prediction, ...] = field(repr=False)
    resources: tuple[Resources, ...] = field(repr=False)


@dataclass(frozen=True, slots=True)
class ClassStats:
    label: str
    support: int
    true_positives: int
    false_positives: int
    false_negatives: int
    f1: float


@dataclass(frozen=True, slots=True)
class HeadStats:
    head: str
    total: int
    groups: int
    answered: int
    abstained: int
    correct: int
    coverage: float
    accuracy: float
    macro_f1: float
    ece: float | None
    ece_bins: int
    calibrated_answers: int
    by_class: tuple[ClassStats, ...]


@dataclass(frozen=True, slots=True)
class ScoredRun:
    receipt: RunReceipt = field(repr=False)
    heads: tuple[HeadStats, ...]

    def aggregate(self) -> dict:
        return {
            "run_digest": self.receipt.digest,
            "contender": self.receipt.contender,
            "origin": self.receipt.origin,
            "fit_scope": self.receipt.fit_scope,
            "heads": [asdict(stats) for stats in self.heads],
            "resources": [resource.aggregate() for resource in self.receipt.resources],
        }


def _number(value: object, *, maximum: float, positive: bool = False) -> bool:
    return type(value) in (int, float) and (0 < value if positive else 0 <= value) and value <= maximum


def _measurements(raw: object, heads: set[str]) -> tuple[Resources, ...]:
    keys = set(Resources.__dataclass_fields__)
    if not isinstance(raw, list) or len(raw) > len(heads):
        raise ReceiptError("invalid resources roster")
    result = {}
    for row in raw:
        if not isinstance(row, dict) or row.keys() != keys:
            raise ReceiptError("invalid resource fields")
        head = row["head"]
        if not isinstance(head, str) or head not in heads or head in result:
            raise ReceiptError("duplicate or unknown resource head")
        if (
            row["mode"] != _MODES[head]
            or row["platform"] not in ("windows", "linux", "macos", "other")
            or row["execution"] not in ("cpu", "gpu", "mixed")
            or not is_opaque_id(row["device_id"])
            or not is_digest(row["protocol_digest"])
        ):
            raise ReceiptError("invalid resource provenance")
        for key in ("samples", "peak_ram_bytes", "disk_bytes", "llm_calls"):
            if type(row[key]) is not int or not 0 <= row[key] <= 10**15:
                raise ReceiptError("invalid resource count")
        if row["samples"] == 0 or row["peak_ram_bytes"] == 0:
            raise ReceiptError("measurement needs nonzero samples and RAM")
        if not _number(row["training_seconds"], maximum=1e8):
            raise ReceiptError("invalid training time")
        for key in ("p95_ms", "max_ms", "throughput_per_second"):
            if row[key] is not None and not _number(row[key], maximum=1e10, positive=True):
                raise ReceiptError("invalid timing measurement")
        p95, peak, throughput = row["p95_ms"], row["max_ms"], row["throughput_per_second"]
        if (p95 is None) != (peak is None) or (p95 is not None and peak < p95):
            raise ReceiptError("p95 and max must be supplied together in order")
        if (row["mode"] == "interactive" and peak is None) or (row["mode"] == "batch" and throughput is None):
            raise ReceiptError("missing timing measurement for head mode")
        result[head] = Resources(**row)
    return tuple(result[key] for key in sorted(result))


def parse_receipt(raw: object, gold: GoldManifest, *, local_rules: bool = False) -> RunReceipt:
    keys = {
        "schema_version",
        "contender",
        "model_id",
        "model_revision",
        "gold_digest",
        "fit_scope",
        "predictions",
        "resources",
    }
    if not isinstance(raw, dict) or raw.keys() != keys:
        raise ReceiptError("invalid receipt fields")
    if type(raw["schema_version"]) is not int or raw["schema_version"] != 1:
        raise ReceiptError("unsupported receipt schema")
    contender = raw["contender"]
    if contender not in (("rules",) if local_rules else ("A", "B", "C", "D")):
        raise ReceiptError("invalid contender")
    if raw["gold_digest"] != gold.digest:
        raise ReceiptError("receipt does not bind this gold manifest")
    if not all(is_opaque_id(raw[key]) for key in ("model_id", "model_revision")):
        raise ReceiptError("invalid model identity")
    scope = raw["fit_scope"]
    if scope not in ("manifest_train_only", "zero_shot", "unknown"):
        raise ReceiptError("invalid fitting scope")
    expected = {(item.head, item.item_id) for item in gold.test_items}
    rows = raw["predictions"]
    if not isinstance(rows, list) or len(rows) != len(expected):
        raise ReceiptError("predictions must match the fixed test roster")
    result = {}
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {"head", "item_id", "predicted_class", "confidence"}:
            raise ReceiptError("invalid prediction fields")
        head, item_id, label, confidence = (
            row["head"],
            row["item_id"],
            row["predicted_class"],
            row["confidence"],
        )
        if not isinstance(head, str) or not is_opaque_id(item_id):
            raise ReceiptError("invalid prediction identity")
        key = (head, item_id)
        if key not in expected or key in result:
            raise ReceiptError("duplicate or unknown key on the fixed test roster")
        if label is not None and label not in gold.class_roster[head]:
            raise ReceiptError("class outside the fixed roster")
        if confidence is not None and (label is None or not _number(confidence, maximum=1)):
            raise ReceiptError("invalid prediction confidence")
        result[key] = Prediction(head, item_id, label, float(confidence) if confidence is not None else None)
    resources = _measurements(raw["resources"], {head for head, _ in expected})
    if local_rules and (resources or scope != "zero_shot"):
        raise ReceiptError("invalid offline rules evidence")
    predictions = tuple(result[key] for key in sorted(result))
    fingerprint = canonical_digest(
        {
            **raw,
            "predictions": [asdict(x) for x in predictions],
            "resources": [asdict(x) for x in resources],
        }
    )
    return RunReceipt(
        fingerprint,
        contender,
        gold.digest,
        scope,
        "executed_local_rules" if local_rules else "recorded_external",
        predictions,
        resources,
    )


def _compare_head(head, items, predictions, classes) -> HeadStats:
    n = len(items)
    rows = [(item.gold_label, predictions[(head, item.item_id)]) for item in items]
    answered = [(gold, pred) for gold, pred in rows if pred.predicted_class is not None]
    correct = sum(gold == pred.predicted_class for gold, pred in answered)
    calibration = [
        (gold == pred.predicted_class, pred.confidence)
        for gold, pred in answered
        if pred.confidence is not None
    ]
    ece = None
    if answered and len(calibration) == len(answered):
        bins: list[list[tuple[bool, float]]] = [[] for _ in range(ECE_BINS)]
        for hit, confidence in calibration:
            bins[min(ECE_BINS - 1, int(confidence * ECE_BINS))].append((hit, confidence))
        ece = math.fsum(
            abs(sum(x for x, _ in bucket) - math.fsum(p for _, p in bucket)) for bucket in bins
        ) / len(answered)
    per_class = []
    for label in classes:
        support = sum(gold == label for gold, _ in rows)
        predicted = sum(pred.predicted_class == label for _, pred in rows)
        hits = sum(gold == label == pred.predicted_class for gold, pred in rows)
        f1 = 2 * hits / (support + predicted) if support + predicted else 0.0
        per_class.append(ClassStats(label, support, hits, predicted - hits, support - hits, f1))
    return HeadStats(
        head,
        n,
        count_evidence_groups(items),
        len(answered),
        n - len(answered),
        correct,
        len(answered) / n,
        correct / n,
        sum(x.f1 for x in per_class) / len(classes),
        ece,
        ECE_BINS,
        len(calibration),
        tuple(per_class),
    )


def score_run(gold: GoldManifest, receipt: RunReceipt) -> ScoredRun:
    predictions = {(x.head, x.item_id): x for x in receipt.predictions}
    if (
        gold.digest != receipt.gold_digest
        or len(predictions) != len(receipt.predictions)
        or predictions.keys() != {(item.head, item.item_id) for item in gold.test_items}
    ):
        raise ReceiptError("predictions must match the fixed test roster")
    by_head = {}
    for item in gold.test_items:
        by_head.setdefault(item.head, []).append(item)
    stats = tuple(
        _compare_head(head, items, predictions, gold.class_roster[head]) for head, items in by_head.items()
    )
    return ScoredRun(receipt, stats)


def _adoption_reason(gold, base, candidate, a_stats, c_stats, owner_device_id) -> tuple[str, str]:
    if gold.evidence_kind != "human_verified":
        return "not_ready", "human_gold_required"
    if (
        a_stats.total < MIN_TEST_ITEMS
        or a_stats.groups < MIN_TEST_GROUPS
        or any(row.support < MIN_CLASS_SUPPORT for row in a_stats.by_class)
    ):
        return "not_ready", "insufficient_predeclared_support"
    classes = set(gold.class_roster[a_stats.head])
    if (
        base.receipt.fit_scope != "manifest_train_only"
        or candidate.receipt.fit_scope != "manifest_train_only"
        or any(
            classes
            != {item.gold_label for item in gold.items if item.split == split and item.head == a_stats.head}
            for split in ("train", "dev")
        )
    ):
        return "not_ready", "disjoint_declared_training_and_dev_classes_required"
    if a_stats.abstained or c_stats.abstained:
        return "not_ready", "complete_coverage_required"
    if a_stats.ece is None or c_stats.ece is None:
        return "not_ready", "complete_calibration_required"
    a_res, c_res = (
        next((r for r in run.receipt.resources if r.head == a_stats.head), None) for run in (base, candidate)
    )
    if (
        not owner_device_id
        or not a_res
        or not c_res
        or a_res.protocol_digest != c_res.protocol_digest
        or any(
            r.device_id != owner_device_id
            or r.platform != "windows"
            or r.execution != "cpu"
            or r.samples < a_stats.total
            for r in (a_res, c_res)
        )
    ):
        return "not_ready", "owner_windows_cpu_evidence_required"
    if c_res.peak_ram_bytes > 2_000_000_000:
        return "not_eligible", "ram_budget_exceeded"
    if c_res.mode == "interactive" and (c_res.max_ms is None or c_res.max_ms > 300):
        return "not_eligible", "interactive_latency_budget_exceeded"
    delta = c_stats.macro_f1 - a_stats.macro_f1
    if delta >= 0.03 or math.isclose(delta, 0.03, abs_tol=1e-12, rel_tol=0):
        return "eligible_for_owner_review", "macro_f1_gain"
    if (
        math.isclose(delta, 0, abs_tol=1e-12, rel_tol=0)
        and a_stats.ece > 1e-12
        and (c_stats.ece <= a_stats.ece / 2 or math.isclose(c_stats.ece, a_stats.ece / 2, rel_tol=1e-12))
    ):
        return "eligible_for_owner_review", "equal_f1_half_ece"
    return "does_not_beat_baseline", "fixed_improvement_floor_not_met"


def compare_runs(
    gold: GoldManifest, scored: Iterable[ScoredRun], *, owner_device_id: str | None = None
) -> dict:
    if owner_device_id is not None and not is_opaque_id(owner_device_id):
        raise ReceiptError("invalid local device identity")
    runs = {}
    for run in scored:
        label = run.receipt.contender
        if label in runs or run.receipt.gold_digest != gold.digest:
            raise ReceiptError("duplicate contender or mismatched gold")
        runs[label] = run
    result = {}
    for head in sorted({item.head for item in gold.test_items}):
        if "A" not in runs or "C" not in runs:
            result[head] = {"status": "not_ready", "reason": "contenders_a_and_c_required"}
            continue
        base, candidate = runs["A"], runs["C"]
        a_stats, c_stats = (next(x for x in run.heads if x.head == head) for run in (base, candidate))
        status, reason = _adoption_reason(gold, base, candidate, a_stats, c_stats, owner_device_id)
        result[head] = {
            "status": status,
            "reason": reason,
            "macro_f1_delta": c_stats.macro_f1 - a_stats.macro_f1,
        }
    eligible = sum(x["status"] == "eligible_for_owner_review" for x in result.values())
    complete_roster = {"A", "B", "C", "D"} <= runs.keys()
    return {
        "heads": result,
        "eligible_heads": eligible,
        "complete_contender_roster": complete_roster,
        "service_eligible_for_review": eligible >= 3 and complete_roster,
        "predeclared_review_minimum": {
            "test_items_per_head": MIN_TEST_ITEMS,
            "test_groups_per_head": MIN_TEST_GROUPS,
            "items_per_class": MIN_CLASS_SUPPORT,
        },
        "warning": "Support floors are safeguards, not statistical/educational validation; all provenance is attested.",
    }
