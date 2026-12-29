"""Score one hash-frozen synthetic retrieval prediction receipt after generation only."""

from __future__ import annotations

import argparse
import json
from hashlib import sha256
from pathlib import Path

from jarvis.ask.onnx_local import PINS, canonical_local_path
from jarvis.llm.json_wire import load_wire_json
from scripts.evaluate_local_embeddings import _records, read_inputs

EXPECTED_MANIFEST = "3b32f006b9c6ce0a07ead015dfa9029701cda1b3ab2f5867054df78c086911e5"
EXPECTED_GOLD = "eb44ef7f4b6128f9efda28e0db53583ff7e5c9c7de974f6973793ea07aa29c13"
EXPECTED_PASSAGES = "578036f6945ccf90f4d2f119e90ee11140b1d123c08ee857b1144683c2a31006"
EXPECTED_QUERIES = "245e68acf106adf77d98ac430921c53b973156391e709fba3ad9983994e6fabf"


def _read_bounded(path: Path, limit: int) -> bytes:
    path = path.absolute()
    canonical_local_path(path)
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Receipt exceeds byte bound")
    return raw


def score(fixtures: Path, predictions: Path, expected_sha: str) -> dict:
    raw = _read_bounded(predictions, 1024 * 1024)
    if sha256(raw).hexdigest() != expected_sha:
        raise ValueError("Prediction receipt does not match the frozen hash")
    report = load_wire_json(raw)
    if not isinstance(report, dict) or report.get("model") not in ("fts5", *PINS):
        raise ValueError("Unexpected model receipt")
    passages, queries, passage_sha, query_sha = read_inputs(fixtures)
    if (passage_sha, query_sha) != (EXPECTED_PASSAGES, EXPECTED_QUERIES) or (
        report.get("passage_sha"),
        report.get("query_sha"),
    ) != (passage_sha, query_sha):
        raise ValueError("Unexpected frozen passage or query receipt")
    manifest = _read_bounded(fixtures / "manifest.json", 16 * 1024)
    if sha256(manifest).hexdigest() != EXPECTED_MANIFEST:
        raise ValueError("Unexpected frozen manifest")
    universe = {row["id"] for row in passages}
    query_roster = {row["id"]: row["language"] for row in queries}
    # First validate the entire prediction roster WITHOUT reading any gold.
    rows = report.get("predictions")
    if not isinstance(rows, list) or len(rows) != 45:
        raise ValueError("Unexpected prediction roster")
    validated = {}
    model = report["model"]
    for row in rows:
        if (
            not isinstance(row, dict)
            or set(row) != {"id", "language", "app_top6", "raw_top6"}
            or not isinstance(row["id"], str)
            or row["id"] not in query_roster
            or row["id"] in validated
            or row["language"] != query_roster[row["id"]]
        ):
            raise ValueError("Unexpected prediction query or language")
        for key in ("app_top6", "raw_top6"):
            ranking = row[key]
            if key == "raw_top6" and model == "fts5":
                if ranking is not None:
                    raise ValueError("FTS5 has no raw semantic ranking")
                continue
            if (
                not isinstance(ranking, list)
                or len(ranking) > 6
                or any(not isinstance(value, str) or value not in universe for value in ranking)
                or len(set(ranking)) != len(ranking)
            ):
                raise ValueError("Unexpected prediction candidate roster")
        validated[row["id"]] = row
    # Gold is opened only here, after hash and candidate validation.
    gold, gold_sha = _records(fixtures / "gold.jsonl", 45)
    if gold_sha != EXPECTED_GOLD:
        raise ValueError("Unexpected frozen gold receipt")
    labels = {}
    for row in gold:
        if (
            not isinstance(row, dict)
            or set(row) != {"id", "relevant_ids"}
            or not isinstance(row["id"], str)
            or row["id"] not in query_roster
            or row["id"] in labels
            or not isinstance(row["relevant_ids"], list)
            or len(row["relevant_ids"]) != 1
            or row["relevant_ids"][0] not in universe
        ):
            raise ValueError("Unexpected gold roster")
        labels[row["id"]] = row["relevant_ids"][0]
    result = {"model": model, "prediction_sha256": expected_sha, "gold_sha256": gold_sha, "counts": {}}
    for channel in ("app_top6", "raw_top6"):
        if model == "fts5" and channel == "raw_top6":
            continue
        groups = {lang: dict(n=0, top1=0, top6=0, empty=0) for lang in ("en", "hi", "hinglish", "overall")}
        for qid, row in validated.items():
            ranking = row[channel]
            hit1 = int(bool(ranking) and ranking[0] == labels[qid])
            hit6 = int(labels[qid] in ranking)
            for lang in (row["language"], "overall"):
                metric = groups[lang]
                metric["n"] += 1
                metric["top1"] += hit1
                metric["top6"] += hit6
                metric["empty"] += int(not ranking)
        result["counts"][channel] = groups
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("predictions", type=Path)
    parser.add_argument("frozen_sha256")
    args = parser.parse_args()
    print(json.dumps(score(args.fixtures, args.predictions, args.frozen_sha256), indent=2))


if __name__ == "__main__":
    main()
