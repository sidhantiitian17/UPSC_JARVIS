import json

from test_bakeoff import comparison, measurement, receipt, relevance
from test_contender_a import _case

from brain.bakeoff import compare_runs, parse_receipt, score_run
from brain.blind_inputs import build_blind_inputs, main
from brain.gold_manifest import parse_gold_manifest


def test_only_test_inputs_are_exported_under_expected_manifest_binding():
    _, gold = _case()
    result = build_blind_inputs(gold)
    assert result["gold_digest"] == gold.digest
    assert {row["item_id"] for row in result["items"]} == {"q6", "q7"}
    assert all(set(row) == {"head", "item_id", "input_digest", "inputs"} for row in result["items"])
    assert all("gold_label" not in str(row) and "reviewer_ids" not in str(row) for row in result["items"])
    assert set(result["class_roster"]["grounded"]) == {"supported", "unsupported"}


def test_cli_blind_file_has_no_labels_or_private_review_metadata(tmp_path, capsys):
    raw, gold = _case()
    p, out = tmp_path / "private-gold.json", tmp_path / "blind.json"
    p.write_text(json.dumps(raw), encoding="utf-8")
    args = [str(p), "--out", str(out)]
    assert main(args) == 0
    assert json.loads(out.read_text()) == build_blind_inputs(gold)
    observed = capsys.readouterr()
    assert "private" not in observed.out + observed.err
    assert "input_digest" not in observed.out
    assert main(args) == 2
    assert json.loads(out.read_text()) == build_blind_inputs(gold)


def test_existing_tiny_human_attestation_is_not_enough_for_review_eligibility():
    decision = comparison(n=10)
    assert decision["heads"]["upsc_relevance"]["reason"] == "insufficient_predeclared_support"
    assert not decision["service_eligible_for_review"]


def test_just_below_review_floor_and_source_aliases_are_not_review_eligible():
    assert comparison(n=299)["heads"]["upsc_relevance"]["reason"] == "insufficient_predeclared_support"


def test_source_aliases_cannot_inflate_independent_group_count():
    raw = relevance(300, kind="human_verified")
    for item in raw["items"]:
        if item["split"] == "test":
            item["source_fingerprint"] = "a" * 64
    gold = parse_gold_manifest(raw)
    a = receipt(gold, resources=[measurement()])
    c = receipt(gold, "C", resources=[measurement()])
    runs = [score_run(gold, parse_receipt(r, gold)) for r in (a, c)]
    assert runs[0].heads[0].groups == 1
    assert (
        compare_runs(gold, runs, owner_device_id="owner-pc")["heads"]["upsc_relevance"]["reason"]
        == "insufficient_predeclared_support"
    )


def test_changing_test_gold_only_changes_opaque_binding_not_blind_rows():
    raw, gold = _case()
    before = build_blind_inputs(gold)
    for item in raw["items"]:
        if item["split"] == "test":
            item["gold_label"] = "unsupported" if item["gold_label"] == "supported" else "supported"
    after = build_blind_inputs(parse_gold_manifest(raw))
    assert before["gold_digest"] != after["gold_digest"]
    assert before["items"] == after["items"]


def test_class_support_below_floor_is_not_review_eligible_even_at_300_rows():
    raw = relevance(300, kind="human_verified")
    rare = [item for item in raw["items"] if item["split"] == "test" and item["gold_label"] == "4"]
    for item in rare[4:]:
        item["gold_label"] = "0"
    gold = parse_gold_manifest(raw)
    runs = [
        score_run(gold, parse_receipt(receipt(gold, contender, resources=[measurement()]), gold))
        for contender in ("A", "C")
    ]
    assert compare_runs(gold, runs, owner_device_id="owner-pc")["heads"]["upsc_relevance"]["reason"] == (
        "insufficient_predeclared_support"
    )


def test_service_recommendation_requires_all_contenders_even_for_three_eligible_heads():
    from test_gold_manifest import manifest, row

    rows = []
    heads = [
        ("upsc_relevance", ("0", "1", "2", "3", "4")),
        ("grounded", ("supported", "unsupported")),
        ("trap_flag", ("extreme_modifier", "no_extreme_modifier")),
    ]
    for hi, (head, labels) in enumerate(heads):
        for si, (split, count) in enumerate((("test", 300), ("train", len(labels)), ("dev", len(labels)))):
            for i in range(count):
                name = f"h{hi}s{si}q{i}"
                rows.append(
                    row(
                        name,
                        split,
                        head=head,
                        gold_label=labels[i % len(labels)],
                        reviewer_ids=["r1"] if split != "train" else [],
                        source_fingerprint=f"{hi * 10000 + si * 1000 + i:064x}",
                        inputs={
                            "prompt": f"Synthetic question {name}.",
                            "quote": f"Synthetic passage {name}.",
                            "answer": "Fictional answer.",
                        },
                    )
                )
    gold = parse_gold_manifest(manifest(*rows, evidence_kind="human_verified"))
    resources = [
        measurement(head=head, mode="batch" if head == "upsc_relevance" else "interactive")
        for head, _ in heads
    ]
    runs = []
    for contender in ("A", "C", "B", "D"):
        value = receipt(gold, contender, resources=resources)
        if contender == "C":
            for pred in value["predictions"]:
                pred["confidence"] = 1.0
        runs.append(score_run(gold, parse_receipt(value, gold)))
    without_all = compare_runs(gold, runs[:2], owner_device_id="owner-pc")
    assert without_all["eligible_heads"] == 3 and not without_all["service_eligible_for_review"]
    complete = compare_runs(gold, runs, owner_device_id="owner-pc")
    assert complete["complete_contender_roster"] and complete["service_eligible_for_review"]


def test_blind_projection_drops_adversarial_gold_in_irrelevant_fields_for_all_heads():
    rows = [
        (
            "syllabus_node",
            "polity",
            {"prompt"},
            {"prompt": "Synthetic subject question", "quote": "GOLD polity", "answer": "GOLD polity"},
        ),
        (
            "grounded",
            "supported",
            {"prompt", "quote", "answer"},
            {
                "prompt": "Synthetic grounding question",
                "quote": "Fictional evidence",
                "answer": "Fictional answer",
                "topic": "GOLD supported",
            },
        ),
        (
            "upsc_relevance",
            "4",
            {"prompt", "topic"},
            {
                "prompt": "Synthetic relevance question",
                "topic": "court",
                "quote": "GOLD 4",
                "answer": "GOLD 4",
            },
        ),
        (
            "directive",
            "discuss",
            {"prompt"},
            {
                "prompt": "Synthetic directive question",
                "topic": "GOLD discuss",
                "quote": "GOLD discuss",
                "answer": "GOLD discuss",
            },
        ),
        (
            "trap_flag",
            "extreme_modifier",
            {"prompt"},
            {
                "prompt": "Synthetic trap question",
                "topic": "GOLD extreme_modifier",
                "quote": "GOLD extreme_modifier",
                "answer": "GOLD extreme_modifier",
            },
        ),
    ]
    from test_gold_manifest import manifest, row

    for head, label, allowed, raw_inputs in rows:
        original = manifest(row(head=head, gold_label=label, inputs=raw_inputs))
        gold = parse_gold_manifest(original)
        exported = build_blind_inputs(gold)["items"][0]
        assert set(exported["inputs"]) == allowed
        assert "GOLD" not in str(exported)
        modified_inputs = {
            field: value if field in allowed else "OTHER GOLD LEAK" for field, value in raw_inputs.items()
        }
        changed = parse_gold_manifest(manifest(row(head=head, gold_label=label, inputs=modified_inputs)))
        assert gold.digest != changed.digest  # full record retains audit binding
        assert build_blind_inputs(changed)["items"][0] == exported
