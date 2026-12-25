from __future__ import annotations

import json

import pytest
from test_gold_manifest import manifest, row

from brain.bakeoff import ReceiptError, compare_runs, parse_receipt, score_run
from brain.bakeoff_cli import main
from brain.gold_manifest import parse_gold_manifest


def relevance(n=5, *, kind="synthetic"):
    items = [
        row(
            f"q{i}",
            head="upsc_relevance",
            gold_label=str(i % 5),
            source_fingerprint=f"{i:064x}",
            reviewer_ids=["r1"] if kind == "human_verified" else [],
        )
        for i in range(n)
    ]
    if kind == "human_verified":
        for offset, split in enumerate(("train", "dev")):
            for i in range(5):
                items.append(
                    row(
                        f"{split}{i}",
                        split,
                        head="upsc_relevance",
                        gold_label=str(i),
                        source_fingerprint=f"{100000 + offset * 100 + i:064x}",
                        reviewer_ids=["r1"] if split == "dev" else [],
                    )
                )
    return manifest(*items, evidence_kind=kind)


def measurement(**changes):
    return {
        "head": "upsc_relevance",
        "mode": "batch",
        "platform": "windows",
        "execution": "cpu",
        "device_id": "owner-pc",
        "protocol_digest": "1" * 64,
        "samples": 500,
        "p95_ms": 200,
        "max_ms": 220,
        "throughput_per_second": 4,
        "peak_ram_bytes": 200_000_000,
        "disk_bytes": 800_000,
        "training_seconds": 5,
        "llm_calls": 0,
        **changes,
    }


def receipt(gold, contender="A", **changes):
    return {
        "schema_version": 1,
        "contender": contender,
        "model_id": f"candidate-{contender.lower()}",
        "model_revision": "v1",
        "gold_digest": gold.digest,
        "fit_scope": "manifest_train_only",
        "predictions": [
            {
                "head": item.head,
                "item_id": item.item_id,
                "predicted_class": item.gold_label,
                "confidence": 0.8,
            }
            for item in gold.test_items
        ],
        "resources": [],
        **changes,
    }


def test_metrics_fixed_denominator_counts_abstention_and_missing_classes():
    gold = parse_gold_manifest(relevance(6))
    raw = receipt(gold)
    raw["predictions"][0]["predicted_class"] = "1"  # wrong
    raw["predictions"][1]["predicted_class"] = None
    raw["predictions"][1]["confidence"] = None
    scored = score_run(gold, parse_receipt(raw, gold))
    stats = scored.heads[0]
    assert stats.total == 6 and stats.answered == 5 and stats.correct == 4
    assert stats.accuracy == pytest.approx(4 / 6)
    assert stats.coverage == pytest.approx(5 / 6)
    assert stats.macro_f1 == pytest.approx(((2 / 3) + 0 + 1 + 1 + 1) / 5)
    assert stats.ece == pytest.approx(0)
    assert stats.by_class[1].support == 1
    sparse = parse_gold_manifest(relevance(1))
    sparse_score = score_run(sparse, parse_receipt(receipt(sparse), sparse)).heads[0]
    assert sparse_score.accuracy == 1 and sparse_score.macro_f1 == pytest.approx(0.2)


def test_incomplete_confidence_does_not_report_false_calibration():
    gold = parse_gold_manifest(relevance())
    raw = receipt(gold)
    raw["predictions"][0]["confidence"] = None
    stats = score_run(gold, parse_receipt(raw, gold)).heads[0]
    assert stats.ece is None
    assert stats.calibrated_answers == 4


@pytest.mark.parametrize(
    "bad", ["missing", "duplicate", "extra", "class", "nan", "bool", "range", "abstain", "digest"]
)
def test_prediction_receipt_refuses_partial_unmatched_or_malformed_rows(bad):
    gold = parse_gold_manifest(relevance())
    raw = receipt(gold)
    rows = raw["predictions"]
    if bad == "missing":
        rows.pop()
    elif bad == "duplicate":
        rows[1] = rows[0].copy()
    elif bad == "extra":
        rows.append({**rows[0], "item_id": "private-stray-id"})
    elif bad == "class":
        rows[0]["predicted_class"] = "private-answer"
    elif bad in ("nan", "bool", "range"):
        rows[0]["confidence"] = {"nan": float("nan"), "bool": True, "range": 1.1}[bad]
    elif bad == "abstain":
        rows[0]["predicted_class"] = None  # still claims confidence
    elif bad == "digest":
        raw["gold_digest"] = "a" * 64
    with pytest.raises(ReceiptError) as err:
        parse_receipt(raw, gold)
    assert "private" not in str(err.value)


def comparison(*, kind="human_verified", base=0.8, candidate=0.9, measure=True, device="owner-pc", n=300):
    gold = parse_gold_manifest(relevance(n, kind=kind))
    runs = []
    for contender, conf in [("A", base), ("C", candidate)]:
        raw = receipt(gold, contender, resources=[measurement()] if measure else [])
        for values in raw["predictions"]:
            values["confidence"] = conf
        runs.append(score_run(gold, parse_receipt(raw, gold)))
    return compare_runs(gold, runs, owner_device_id=device)


def test_adoption_is_review_only_on_paired_human_evidence_with_hardware_and_f1_or_ece_win():
    decision = comparison()
    assert decision["eligible_heads"] == 1 and not decision["service_eligible_for_review"]
    assert decision["heads"]["upsc_relevance"]["status"] == "eligible_for_owner_review"
    assert decision["heads"]["upsc_relevance"]["reason"] == "equal_f1_half_ece"
    assert comparison(kind="synthetic")["heads"]["upsc_relevance"]["reason"] == "human_gold_required"
    assert (
        comparison(measure=False)["heads"]["upsc_relevance"]["reason"]
        == "owner_windows_cpu_evidence_required"
    )
    assert (
        comparison(device="different-pc")["heads"]["upsc_relevance"]["reason"]
        == "owner_windows_cpu_evidence_required"
    )
    assert (
        comparison(base=1.0, candidate=1.0)["heads"]["upsc_relevance"]["status"] == "does_not_beat_baseline"
    )


def test_adoption_refuses_abstention_and_not_comparable_hardware():
    gold = parse_gold_manifest(relevance(300, kind="human_verified"))
    a = receipt(gold, resources=[measurement()])
    c = receipt(gold, "C", resources=[measurement(protocol_digest="2" * 64)])

    def decision():
        runs = [score_run(gold, parse_receipt(x, gold)) for x in (a, c)]
        return compare_runs(gold, runs, owner_device_id="owner-pc")["heads"]["upsc_relevance"]

    assert decision()["reason"] == "owner_windows_cpu_evidence_required"
    c["resources"] = [measurement()]
    c["predictions"][0].update(predicted_class=None, confidence=None)
    assert decision()["reason"] == "complete_coverage_required"


def test_cli_external_teacher_agreement_and_fail_closed_errors(tmp_path, capsys):
    raw = relevance()
    gold = parse_gold_manifest(raw)
    path, teacher_path = tmp_path / "local-private-gold.json", tmp_path / "local-private-teacher.json"
    path.write_text(json.dumps(raw), encoding="utf-8")
    teacher = receipt(gold, "D", fit_scope="zero_shot")
    teacher_path.write_text(json.dumps(teacher), encoding="utf-8")
    assert main([str(path), "--no-rules", "--receipt", str(teacher_path)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["teacher_agreement"]["upsc_relevance"] == {"accuracy": 1.0, "coverage": 1.0, "total": 5}
    teacher["predictions"].pop()
    teacher_path.write_text(json.dumps(teacher), encoding="utf-8")
    assert main([str(path), "--no-rules", "--receipt", str(teacher_path)]) == 2
    captured = capsys.readouterr()
    assert captured.out == "" and "fixed test roster" in captured.err and "private" not in captured.err


def test_interactive_gate_uses_max_not_just_p95_and_never_accepts_ram_overrun():
    rows = [
        row(
            f"{split}{i}",
            split,
            head="grounded",
            gold_label="supported" if i % 2 == 0 else "unsupported",
            reviewer_ids=["r1"] if split != "train" else [],
            source_fingerprint=f"{offset * 1000 + i:064x}",
            inputs={
                "prompt": f"Synthetic question {split} {i}",
                "quote": f"Synthetic passage {split} {i}",
                "answer": "red",
            },
        )
        for offset, (split, count) in enumerate((("test", 300), ("train", 2), ("dev", 2)))
        for i in range(count)
    ]
    gold = parse_gold_manifest(manifest(*rows, evidence_kind="human_verified"))
    a = receipt(gold, resources=[measurement(head="grounded", mode="interactive")])
    c = receipt(gold, "C", resources=[measurement(head="grounded", mode="interactive", max_ms=301)])
    for item in c["predictions"]:
        item["confidence"] = 1.0

    def verdict():
        runs = [score_run(gold, parse_receipt(raw, gold)) for raw in (a, c)]
        return compare_runs(gold, runs, owner_device_id="owner-pc")["heads"]["grounded"]

    assert verdict()["reason"] == "interactive_latency_budget_exceeded"
    c["resources"][0]["max_ms"] = 300
    assert verdict()["status"] == "eligible_for_owner_review"
    c["resources"][0]["peak_ram_bytes"] = 2_000_000_001
    assert verdict()["reason"] == "ram_budget_exceeded"


def test_material_macro_f1_gain_does_not_depend_on_calibration_win():
    gold = parse_gold_manifest(relevance(300, kind="human_verified"))
    a = receipt(gold, resources=[measurement()])
    c = receipt(gold, "C", resources=[measurement()])
    for sample_a, sample_c in zip(a["predictions"][:30], c["predictions"][:30], strict=True):
        sample_a.update(predicted_class=str((int(sample_a["predicted_class"]) + 1) % 5), confidence=0.0)
        sample_c.update(confidence=0.0)
    runs = [score_run(gold, parse_receipt(raw, gold)) for raw in (a, c)]
    assert runs[1].heads[0].ece > runs[0].heads[0].ece
    report = compare_runs(gold, runs, owner_device_id="owner-pc")
    assert report["heads"]["upsc_relevance"]["reason"] == "macro_f1_gain"
