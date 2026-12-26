"""Run local decision rules and score private model receipts without network I/O."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from brain.bakeoff import ReceiptError, compare_runs, parse_receipt, score_run
from brain.gold_manifest import ManifestError, load_gold_manifest, project_inputs, read_local_json


class _DenyStudyAI:
    def study_llm(self, *_args, **_kwargs):
        raise RuntimeError("study AI is unavailable during offline evaluation")


def _rules_receipt(gold):
    try:
        from jarvis.brain.decisions import DecisionClient, DecisionInput
    except ImportError:
        raise ReceiptError(
            "sidecar imports unavailable; use its environment and PYTHONPATH or --no-rules"
        ) from None
    client = DecisionClient(_DenyStudyAI())
    predictions = []
    for item in gold.test_items:
        fields = project_inputs(item.head, item.inputs)
        if item.head == "syllabus_node":
            # Give the current advisory rule every fixed subject candidate,
            # never the human label. Ties and no-match cases are abstentions.
            found = []
            for label in gold.class_roster[item.head]:
                topic = label.replace("_", " ")
                body = DecisionInput(**{**fields, "topic": topic}, ai=False)
                if client.decide(body)[item.head].value == topic:
                    found.append(label)
            value = found[0] if len(found) == 1 else None
        else:
            selected = client.decide(DecisionInput(**fields, ai=False))[item.head].value
            if item.head == "grounded":
                value = {"literal match": "supported", "no literal match": "unsupported"}.get(selected)
            elif item.head == "trap_flag":
                value = "no_extreme_modifier" if selected == "no extreme modifier" else "extreme_modifier"
            else:
                value = selected if selected in gold.class_roster[item.head] else None
        predictions.append(
            {"head": item.head, "item_id": item.item_id, "predicted_class": value, "confidence": None}
        )
    return parse_receipt(
        {
            "schema_version": 1,
            "contender": "rules",
            "model_id": "jarvis-rule-heads",
            "model_revision": "adapter-v2",
            "gold_digest": gold.digest,
            "fit_scope": "zero_shot",
            "predictions": predictions,
            "resources": [],
        },
        gold,
        local_rules=True,
    )


def _report(gold, receipts, owner_device_id):
    scores = [score_run(gold, receipt) for receipt in receipts]
    decision = compare_runs(gold, scores, owner_device_id=owner_device_id)
    teacher = next((run for run in scores if run.receipt.contender == "D"), None)
    return {
        "schema_version": 1,
        "gold": {
            "digest": gold.digest,
            "evidence_kind": gold.evidence_kind,
            "label_provenance": "owner_attested_not_independently_verified"
            if gold.evidence_kind == "human_verified"
            else "synthetic_fixture",
            "test_items": len(gold.test_items),
            "unevaluated_heads": sorted(set(gold.class_roster) - {item.head for item in gold.test_items}),
        },
        "runs": [score.aggregate() for score in scores],
        "adoption": decision,
        "teacher_agreement": None
        if teacher is None
        else {
            stats.head: {"accuracy": stats.accuracy, "coverage": stats.coverage, "total": stats.total}
            for stats in teacher.heads
        },
        "limits": [
            "Only subject-level syllabus and extreme-modifier trap checks are represented.",
            "Rules are a fixed advisory comparator, not contender A or verification of facts.",
            "Imported labels, fitting scope and resource evidence are attestations; never auto-activate a model.",
            "Synthetic runs verify software, not learner accuracy or educational outcomes.",
        ],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gold", type=Path)
    parser.add_argument("--receipt", type=Path, action="append", default=[])
    parser.add_argument(
        "--owner-device-id", help="Opaque ID matching both supplied Windows CPU measurements."
    )
    parser.add_argument(
        "--no-rules", action="store_true", help="Only score receipt files; no sidecar required."
    )
    args = parser.parse_args(argv)
    try:
        if len(args.receipt) > 4 or (args.no_rules and not args.receipt):
            raise ReceiptError("provide one to four contender receipts or run local rules")
        gold = load_gold_manifest(args.gold)
        receipts = [parse_receipt(read_local_json(path), gold) for path in args.receipt]
        if not args.no_rules:
            receipts.insert(0, _rules_receipt(gold))
        report = _report(gold, receipts, args.owner_device_id)
    except (ReceiptError, ManifestError) as exc:
        print(f"Bake-off refused: {exc}", file=sys.stderr)
        return 2
    except (RuntimeError, TypeError, ValueError, AttributeError, KeyError, OSError):
        # Decoder and app diagnostics may contain private input details.
        print("Bake-off failed during local evaluation", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
