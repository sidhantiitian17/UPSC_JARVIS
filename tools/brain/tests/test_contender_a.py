from __future__ import annotations

import json

import pytest
from test_gold_manifest import manifest, row

from brain.bakeoff import parse_receipt, score_run
from brain.contender_a import fit_a, input_digest, main
from brain.gold_manifest import parse_gold_manifest


def _case():
    rows = []
    for i, (split, label) in enumerate(
        [
            ("train", "supported"),
            ("train", "supported"),
            ("train", "unsupported"),
            ("train", "unsupported"),
            ("dev", "supported"),
            ("dev", "unsupported"),
            ("test", "supported"),
            ("test", "unsupported"),
        ]
    ):
        rows.append(
            row(
                f"q{i}",
                split,
                head="grounded",
                gold_label=label,
                source_fingerprint=f"{i:064x}",
                inputs={
                    "prompt": f"Synthetic question {i}.",
                    "quote": f"Fictional passage {i}.",
                    "answer": "x",
                },
            )
        )
    raw = manifest(*rows)
    return raw, parse_gold_manifest(raw)


def _vectors(gold):
    return {
        "schema_version": 1,
        "gold_digest": gold.digest,
        "embedding_model_id": "synthetic-vectors",
        "embedding_revision": "a" * 64,
        "embedding_fit_scope": "frozen_before_split",
        "input_encoding": "decision-input-v2",
        "dimension": 2,
        "embeddings": [
            {
                "head": item.head,
                "item_id": item.item_id,
                "input_digest": input_digest(item),
                "vector": [1.0, 0.01] if item.gold_label == "supported" else [0.01, 1.0],
            }
            for item in gold.items
        ],
    }


def test_actual_knn_receipt_scores_against_frozen_roster():
    _, gold = _case()
    result = fit_a(gold, _vectors(gold))
    receipt = parse_receipt(result.receipt, gold)
    stats = score_run(gold, receipt).heads[0]
    assert receipt.contender == "A"
    assert result.receipt["fit_scope"] == "manifest_train_only"
    assert len(result.receipt["model_revision"]) == 64
    assert stats.correct == 2 and stats.coverage == 1.0
    assert 0 < stats.ece < 1
    assert result.tuning[0].n_train == 4 and result.tuning[0].n_dev == 2
    assert result.tuning[0].k in (1, 3)


def test_test_labels_do_not_affect_fitted_hash_or_predictions():
    raw, gold = _case()
    vectors = _vectors(gold)
    result = fit_a(gold, vectors)
    for item in raw["items"]:
        if item["split"] == "test":
            item["gold_label"] = "unsupported" if item["gold_label"] == "supported" else "supported"
    altered = parse_gold_manifest(raw)
    vectors["gold_digest"] = altered.digest
    changed = fit_a(altered, vectors)
    assert result.receipt["model_revision"] == changed.receipt["model_revision"]
    assert result.receipt["predictions"] == changed.receipt["predictions"]
    assert result.receipt["gold_digest"] != changed.receipt["gold_digest"]
    assert score_run(altered, parse_receipt(changed.receipt, altered)).heads[0].accuracy == 0.0


def test_test_vectors_affect_predictions_but_not_model_revision_or_tuning():
    _, gold = _case()
    vectors = _vectors(gold)
    result = fit_a(gold, vectors)
    for embed in vectors["embeddings"]:
        if embed["item_id"] in ("q6", "q7"):
            embed["vector"].reverse()
    changed = fit_a(gold, vectors)
    assert result.receipt["model_revision"] == changed.receipt["model_revision"]
    assert result.tuning == changed.tuning
    assert result.receipt["predictions"] != changed.receipt["predictions"]
    assert result.embedding_manifest_digest != changed.embedding_manifest_digest


def test_train_and_dev_missing_class_are_refused():
    raw, _ = _case()
    for split in ("train", "dev"):
        copied = json.loads(json.dumps(raw))
        for item in copied["items"]:
            if item["split"] == split:
                item["gold_label"] = "supported"
        gold = parse_gold_manifest(copied)
        with pytest.raises(ValueError, match=rf"{split}.*class"):
            fit_a(gold, _vectors(gold))


@pytest.mark.parametrize(
    "bad", ["missing", "duplicate", "unknown", "hash", "bool", "inf", "zero", "dim", "gold"]
)
def test_invalid_or_unbound_vector_receipts_fail_without_echoing_content(bad):
    _, gold = _case()
    vectors = _vectors(gold)
    rows = vectors["embeddings"]
    if bad == "missing":
        rows.pop()
    elif bad == "duplicate":
        rows[1] = rows[0].copy()
    elif bad == "unknown":
        rows[0]["item_id"] = "private-student"
    elif bad == "hash":
        rows[0]["input_digest"] = "b" * 64
    elif bad == "gold":
        vectors["gold_digest"] = "b" * 64
    else:
        rows[0]["vector"] = {
            "bool": [True, 1.0],
            "inf": [float("inf"), 0.0],
            "zero": [0.0, 0.0],
            "dim": [1.0],
        }[bad]
    with pytest.raises(ValueError) as error:
        fit_a(gold, vectors)
    assert "private" not in str(error.value)


def test_order_invariance_and_model_revision_binds_embedding_revision_and_fit_data():
    _, gold = _case()
    vectors = _vectors(gold)
    baseline = fit_a(gold, vectors)
    vectors["embeddings"].reverse()
    assert fit_a(gold, vectors) == baseline
    vectors["embedding_revision"] = "b" * 64
    assert fit_a(gold, vectors).receipt["model_revision"] != baseline.receipt["model_revision"]
    vectors["embedding_revision"] = "a" * 64
    next(emb for emb in vectors["embeddings"] if emb["item_id"] == "q4")["vector"] = [0.9, 0.1]
    assert fit_a(gold, vectors).receipt["model_revision"] != baseline.receipt["model_revision"]


def test_cli_writes_new_private_receipt_only_and_prints_no_identifying_metadata(tmp_path, capsys):
    raw, gold = _case()
    gold_path, embed_path, output = (
        tmp_path / x for x in ("private-gold.json", "private-vec.json", "receipt.json")
    )
    gold_path.write_text(json.dumps(raw), encoding="utf-8")
    embed_path.write_text(json.dumps(_vectors(gold)), encoding="utf-8")
    args = [str(gold_path), str(embed_path), "--out", str(output)]
    assert main(args) == 0
    captured = capsys.readouterr()
    summary = json.loads(captured.out)
    assert summary["predictions"] == 2
    assert "private" not in captured.out + captured.err
    before = output.read_bytes()
    assert parse_receipt(json.loads(before), gold).contender == "A"
    assert main(args) == 2
    assert output.read_bytes() == before
    assert "private" not in capsys.readouterr().err


def test_unattested_embedding_fit_scope_allows_scoring_but_not_review_eligibility():
    _, gold = _case()
    vectors = _vectors(gold)
    vectors["embedding_fit_scope"] = "unknown"
    result = fit_a(gold, vectors)
    assert result.receipt["fit_scope"] == "unknown"
    assert score_run(gold, parse_receipt(result.receipt, gold)).heads[0].accuracy == 1.0


def test_knn_predicts_multiclass_relevance_without_inferred_test_targets():
    rows = [
        row(
            f"{split}{i}",
            split,
            head="upsc_relevance",
            gold_label=str(i),
            source_fingerprint=f"{offset * 100 + i:064x}",
            inputs={"prompt": f"Synthetic question {split} {i}"},
        )
        for offset, split in enumerate(("train", "dev", "test"))
        for i in range(5)
    ]
    gold = parse_gold_manifest(manifest(*rows))
    vectors = _vectors(gold)
    vectors["dimension"] = 5
    for emb in vectors["embeddings"]:
        # Deliberately separable synthetic input vectors; this is a software canary only.
        index = int(emb["item_id"][-1])
        emb["vector"] = [float(i == index) for i in range(5)]
    result = fit_a(gold, vectors)
    stats = score_run(gold, parse_receipt(result.receipt, gold)).heads[0]
    assert stats.total == 5 and stats.accuracy == stats.macro_f1 == 1.0


def test_knn_ignores_gold_encoded_in_irrelevant_fields_and_preserves_feature_hashes():
    raw, gold = _case()
    vectors = _vectors(gold)
    baseline = fit_a(gold, vectors)
    for item in raw["items"]:
        item["inputs"]["topic"] = f"GOLD {item['gold_label']}"  # not a grounding input
    changed_gold = parse_gold_manifest(raw)
    assert changed_gold.digest != gold.digest
    vectors["gold_digest"] = changed_gold.digest
    changed = fit_a(changed_gold, vectors)
    assert changed.tuning == baseline.tuning
    assert changed.receipt["model_revision"] == baseline.receipt["model_revision"]
    assert changed.receipt["predictions"] == baseline.receipt["predictions"]


def test_old_full_field_embedding_receipt_is_not_accepted():
    _, gold = _case()
    vectors = _vectors(gold)
    vectors["input_encoding"] = "decision-input-v1"
    with pytest.raises(ValueError, match="binding"):
        fit_a(gold, vectors)
    vectors["input_encoding"] = "decision-input-v2"
    from dataclasses import asdict

    from brain.gold_manifest import canonical_digest

    first = gold.items[0]
    vectors["embeddings"][0]["input_digest"] = canonical_digest(
        {
            "encoding": "decision-input-v1",
            "head": first.head,
            "inputs": asdict(first.inputs),
        }
    )
    with pytest.raises(ValueError, match="unbound"):
        fit_a(gold, vectors)
