"""Explicit owner-local export of unlabelled embedding/prediction input."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from brain.gold_manifest import (
    GoldItem,
    GoldManifest,
    ManifestError,
    canonical_digest,
    load_gold_manifest,
    project_inputs,
)

INPUT_ENCODING = "decision-input-v2"


def embedding_input(item: GoldItem) -> dict:
    """Only the task and its exact input fields: never labels or reviewer data."""
    return {"head": item.head, "inputs": project_inputs(item.head, item.inputs)}


def input_digest(item: GoldItem) -> str:
    return canonical_digest({"encoding": INPUT_ENCODING, **embedding_input(item)})


def build_blind_inputs(gold: GoldManifest, split: str = "test") -> dict:
    if split not in ("train", "dev", "test"):
        raise ManifestError("invalid requested split")
    items = [
        {"item_id": item.item_id, "input_digest": input_digest(item), **embedding_input(item)}
        for item in gold.items
        if item.split == split
    ]
    if not items:
        raise ManifestError("requested split is empty")
    return {
        "schema_version": 1,
        "gold_digest": gold.digest,
        "split": split,
        "input_encoding": INPUT_ENCODING,
        "class_roster": {head: list(labels) for head, labels in gold.class_roster.items()},
        "items": items,
    }


def write_private_json(path: Path, value: object) -> None:
    """Create (never overwrite) an explicit local output, restrictive on POSIX."""
    try:
        data = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(data)
    except (OSError, ValueError, TypeError):
        raise ManifestError("cannot create new local output file") from None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gold", type=Path)
    parser.add_argument("--split", choices=("train", "dev", "test"), default="test")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = build_blind_inputs(load_gold_manifest(args.gold), args.split)
        write_private_json(args.out, result)
    except ManifestError as exc:
        print(f"Export refused: {exc}", file=sys.stderr)
        return 2
    print(
        json.dumps({"gold_digest": result["gold_digest"], "split": args.split, "items": len(result["items"])})
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
