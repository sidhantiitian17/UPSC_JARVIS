"""Contender A: deterministic local cosine kNN on owner-supplied embeddings.

No embedding model is fetched or invoked. The nearest neighbours come only from
train; k and Laplace-smoothed vote temperature are selected only on dev; the
frozen configuration predicts test once. Imported embedding provenance is an
attestation. A synthetic-vector run does not establish model accuracy.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter
from dataclasses import asdict, dataclass
from pathlib import Path

from brain.bakeoff import ReceiptError, parse_receipt
from brain.blind_inputs import INPUT_ENCODING, input_digest, write_private_json
from brain.gold_manifest import (
    GoldItem,
    GoldManifest,
    ManifestError,
    canonical_digest,
    is_digest,
    is_opaque_id,
    load_gold_manifest,
    read_local_json,
)

ALGORITHM = "cosine-knn-v1"
K_CHOICES = (1, 3, 5)
TEMPERATURES = (1.0, 0.5, 2.0)
MAX_DIMENSION = 4096
MAX_VECTOR_CELLS = 2_000_000
MAX_SIMILARITY_WORK = 250_000_000


@dataclass(frozen=True, slots=True)
class Tuning:
    head: str
    n_train: int
    n_dev: int
    k: int
    temperature: float
    dev_macro_f1: float
    dev_log_loss: float


@dataclass(frozen=True, slots=True)
class AResult:
    receipt: dict
    tuning: tuple[Tuning, ...]
    embedding_manifest_digest: str


@dataclass(frozen=True, slots=True)
class _Vector:
    exact: tuple[float, ...]
    unit: tuple[float, ...]


def _vectors(gold: GoldManifest, raw: object):
    keys = {
        "schema_version",
        "gold_digest",
        "embedding_model_id",
        "embedding_revision",
        "embedding_fit_scope",
        "input_encoding",
        "dimension",
        "embeddings",
    }
    if not isinstance(raw, dict) or raw.keys() != keys:
        raise ReceiptError("invalid embedding manifest fields")
    if (
        type(raw["schema_version"]) is not int
        or raw["schema_version"] != 1
        or raw["gold_digest"] != gold.digest
        or raw["input_encoding"] != INPUT_ENCODING
        or raw["embedding_fit_scope"] not in ("frozen_before_split", "manifest_train_only", "unknown")
        or not is_opaque_id(raw["embedding_model_id"])
        or not is_digest(raw["embedding_revision"])
    ):
        raise ReceiptError("invalid embedding manifest binding")
    dimension = raw["dimension"]
    if (
        type(dimension) is not int
        or not 1 <= dimension <= MAX_DIMENSION
        or len(gold.items) * dimension > MAX_VECTOR_CELLS
    ):
        raise ReceiptError("embedding dimensions exceed local work budget")
    expected = {(item.head, item.item_id): item for item in gold.items}
    rows = raw["embeddings"]
    if not isinstance(rows, list) or len(rows) != len(expected):
        raise ReceiptError("embeddings must match the entire fixed manifest roster")
    result = {}
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {"head", "item_id", "input_digest", "vector"}:
            raise ReceiptError("invalid embedding row fields")
        head, item_id = row["head"], row["item_id"]
        if not isinstance(head, str) or not is_opaque_id(item_id):
            raise ReceiptError("invalid embedding identity")
        key = (head, item_id)
        if key not in expected or key in result or row["input_digest"] != input_digest(expected[key]):
            raise ReceiptError("duplicate, unknown or unbound embedding")
        values = row["vector"]
        if (
            not isinstance(values, list)
            or len(values) != dimension
            or any(type(x) not in (int, float) or not -1e12 <= x <= 1e12 for x in values)
        ):
            raise ReceiptError("invalid embedding values")
        exact = tuple(float(value) for value in values)
        norm = math.sqrt(math.fsum(value * value for value in exact))
        if not norm:
            raise ReceiptError("embedding must have finite nonzero cosine norm")
        unit = tuple(value / norm for value in exact)
        result[key] = _Vector(exact, unit)
    meta = {
        "embedding_model_id": raw["embedding_model_id"],
        "embedding_revision": raw["embedding_revision"],
        "embedding_fit_scope": raw["embedding_fit_scope"],
        "input_encoding": INPUT_ENCODING,
        "dimension": dimension,
    }
    fingerprint = canonical_digest(
        {
            **meta,
            "gold_digest": gold.digest,
            "vectors": [[head, item_id, result[(head, item_id)].exact] for head, item_id in sorted(result)],
        }
    )
    return meta, fingerprint, result


def _key(item: GoldItem) -> tuple[str, str]:
    return item.head, item.item_id


def _neighbours(query: GoldItem, train: list[GoldItem], vectors) -> list[str]:
    unit = vectors[_key(query)].unit
    distances = []
    for sample in train:
        other = vectors[_key(sample)].unit
        score = math.fsum(a * b for a, b in zip(unit, other, strict=True))
        distances.append((-score, sample.item_id, sample.gold_label))
    distances.sort()
    return [entry[2] for entry in distances[: max(K_CHOICES)]]


def _probabilities(neighbours: list[str], classes: tuple[str, ...], k: int, temperature: float):
    votes = Counter(neighbours[:k])
    # Fixed smoothing avoids undefined confidence/log loss if a class received no neighbours.
    weighted = [(votes[label] + 0.5) ** (1 / temperature) for label in classes]
    total = math.fsum(weighted)
    return [value / total for value in weighted]


def _select(neighbours, classes, k, temperature) -> tuple[str, float, dict]:
    probs = _probabilities(neighbours, classes, k, temperature)
    index = max(range(len(classes)), key=probs.__getitem__)
    return classes[index], probs[index], dict(zip(classes, probs, strict=True))


def _dev_score(gold_labels, predicted, classes) -> float:
    scores = []
    for label in classes:
        support = gold_labels.count(label)
        guesses = predicted.count(label)
        hits = sum(a == label == b for a, b in zip(gold_labels, predicted, strict=True))
        scores.append(2 * hits / (support + guesses) if support + guesses else 0.0)
    return math.fsum(scores) / len(classes)


def _tune(head, classes, train, dev, vectors) -> Tuning:
    for split, group in (("train", train), ("dev", dev)):
        if set(classes) != {item.gold_label for item in group}:
            raise ReceiptError(f"{split} split must contain every fixed head class")
    nearest = [_neighbours(item, train, vectors) for item in dev]
    labels = [item.gold_label for item in dev]
    choices = []
    for k in K_CHOICES:
        if k > len(train):
            continue
        for preference, temperature in enumerate(TEMPERATURES):
            scores = [_select(neighbors, classes, k, temperature) for neighbors in nearest]
            f1 = _dev_score(labels, [value[0] for value in scores], classes)
            nll = -math.fsum(
                math.log(value[2][label]) for value, label in zip(scores, labels, strict=True)
            ) / len(dev)
            # F1 primary, dev NLL secondary; smaller k then a fixed temperature order break ties.
            choices.append((-f1, nll, k, preference, temperature))
    f1, nll, k, _, temp = min(choices)
    return Tuning(head, len(train), len(dev), k, temp, -f1, nll)


def fit_a(gold: GoldManifest, raw_vectors: object) -> AResult:
    meta, fingerprint, vectors = _vectors(gold, raw_vectors)
    heads = sorted({item.head for item in gold.test_items})
    fitted = []
    tuning = []
    train_by_head = {}
    test_by_head = {}
    work = 0
    for head in heads:
        splits = {
            split: [item for item in gold.items if item.head == head and item.split == split]
            for split in ("train", "dev", "test")
        }
        work += len(splits["train"]) * (len(splits["dev"]) + len(splits["test"])) * meta["dimension"]
        if work > MAX_SIMILARITY_WORK:
            raise ReceiptError("cosine kNN exceeds the local measurement work budget")
        train, dev = splits["train"], splits["dev"]
        classes = gold.class_roster[head]
        selection = _tune(head, classes, train, dev, vectors)
        tuning.append(selection)
        train_by_head[head] = train
        test_by_head[head] = splits["test"]
        # The fitted revision deliberately excludes all test items, labels,
        # vectors and the whole-manifest digest. Dev is tuning provenance only.
        fitted.append(
            {
                "head": head,
                "classes": classes,
                "tuning": asdict(selection),
                "fit_rows": [
                    [
                        item.split,
                        item.item_id,
                        item.group_id,
                        item.source_fingerprint,
                        item.gold_label,
                        input_digest(item),
                        vectors[_key(item)].exact,
                    ]
                    for item in [*train, *dev]
                ],
            }
        )
    model_revision = canonical_digest({"algorithm": ALGORITHM, "embedding": meta, "fitted": fitted})
    predictions = []
    for selected in tuning:
        head = selected.head
        for item in test_by_head[head]:
            label, confidence, _ = _select(
                _neighbours(item, train_by_head[head], vectors),
                gold.class_roster[head],
                selected.k,
                selected.temperature,
            )
            predictions.append(
                {
                    "head": head,
                    "item_id": item.item_id,
                    "predicted_class": label,
                    "confidence": confidence,
                }
            )
    receipt = {
        "schema_version": 1,
        "contender": "A",
        "model_id": ALGORITHM,
        "model_revision": model_revision,
        "gold_digest": gold.digest,
        "fit_scope": "unknown" if meta["embedding_fit_scope"] == "unknown" else "manifest_train_only",
        "predictions": predictions,
        "resources": [],
    }
    parse_receipt(receipt, gold)
    return AResult(receipt, tuple(tuning), fingerprint)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gold", type=Path)
    parser.add_argument("vectors", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        gold = load_gold_manifest(args.gold)
        result = fit_a(gold, read_local_json(args.vectors))
        write_private_json(args.out, result.receipt)
    except (ManifestError, ReceiptError) as exc:
        print(f"Contender A refused: {exc}", file=sys.stderr)
        return 2
    print(
        json.dumps(
            {
                "contender": "A",
                "gold_digest": gold.digest,
                "evidence_kind": gold.evidence_kind,
                "label_provenance": "owner_attested_not_independently_verified"
                if gold.evidence_kind == "human_verified"
                else "synthetic_fixture",
                "model_revision": result.receipt["model_revision"],
                "embedding_manifest_digest": result.embedding_manifest_digest,
                "predictions": len(result.receipt["predictions"]),
                "tuning": [asdict(value) for value in result.tuning],
                "resource_evidence": "unmeasured",
            },
            indent=2,
            allow_nan=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
