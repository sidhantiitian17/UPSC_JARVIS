from __future__ import annotations

import json
from dataclasses import FrozenInstanceError

import pytest

from brain.gold_manifest import ManifestError, load_gold_manifest, parse_gold_manifest


def row(item_id="q1", split="test", **updates):
    values = {
        "item_id": item_id,
        "head": "directive",
        "group_id": f"paper-{item_id}",
        "source_fingerprint": ("a" if item_id == "q1" else "b") * 64,
        "split": split,
        "gold_label": "discuss",
        "reviewer_ids": [],
        "inputs": {"prompt": f"Discuss synthetic example {item_id}."},
    }
    values.update(updates)
    return values


def manifest(*items, evidence_kind="synthetic"):
    return {"schema_version": 1, "evidence_kind": evidence_kind, "items": list(items)}


def test_manifest_has_immutable_typed_rows_receipt_and_fixed_roster():
    raw = manifest(row(), row("q2", "train"))
    result = parse_gold_manifest(raw)
    assert result.evidence_kind == "synthetic"
    assert result.test_items[0].item_id == "q1"
    assert len(result.digest) == len(result.test_items[0].content_fingerprint) == 64
    assert set(result.class_roster) == {
        "syllabus_node",
        "grounded",
        "upsc_relevance",
        "directive",
        "trap_flag",
    }
    assert result.class_roster["upsc_relevance"] == ("0", "1", "2", "3", "4")
    raw["items"][0]["inputs"]["prompt"] = "mutated"
    assert result.test_items[0].inputs.prompt == "Discuss synthetic example q1."
    with pytest.raises(FrozenInstanceError):
        result.test_items[0].gold_label = "examine"
    with pytest.raises(TypeError):
        result.class_roster["directive"] = ("examine",)


def test_receipt_is_order_invariant_but_changes_if_gold_or_exact_input_changes():
    first, second = row(), row("q2", "train")
    assert (
        parse_gold_manifest(manifest(first, second)).digest
        == parse_gold_manifest(manifest(second, first)).digest
    )
    original = parse_gold_manifest(manifest(first)).digest
    assert parse_gold_manifest(manifest({**first, "gold_label": "examine"})).digest != original
    assert (
        parse_gold_manifest(manifest({**first, "inputs": {"prompt": "discuss synthetic example q1."}})).digest
        != original
    )


@pytest.mark.parametrize("shared", ["group_id", "source_fingerprint", "question", "citation", "item_id"])
def test_cross_split_groups_sources_question_citations_and_ids_fail_closed(shared):
    first = row(inputs={"prompt": "Ｄiscuss lemon forests.", "quote": "A synthetic witness passage."})
    second = row("q2", "train")
    if shared == "question":
        second["inputs"] = {"prompt": "discuss\u200b   LEMON forests!"}
    elif shared == "citation":
        first.update(head="grounded", gold_label="supported")
        first["inputs"]["answer"] = "witness"
        second.update(head="grounded", gold_label="unsupported")
        second["inputs"].update(quote="A   synthetic witness passage", answer="unrelated")
    else:
        second[shared] = first[shared]
    with pytest.raises(ManifestError, match="crosses splits|changes identity"):
        parse_gold_manifest(manifest(first, second))


def test_same_paper_and_same_question_across_heads_inside_one_split_are_allowed():
    first = row()
    other = {**first, "head": "upsc_relevance", "gold_label": "3"}
    result = parse_gold_manifest(manifest(first, other))
    assert len(result.test_items) == 2


@pytest.mark.parametrize("other", [row(), row("q2", inputs={"prompt": "Discuss synthetic example q1."})])
def test_duplicate_calibration_examples_cannot_change_weight(other):
    with pytest.raises(ManifestError, match="duplicate"):
        parse_gold_manifest(manifest(row(), other))


def test_targeted_foil_in_same_split_can_change_evidence():
    common = {"head": "grounded", "gold_label": "supported"}
    first = row(
        inputs={"prompt": "Synthetic question.", "quote": "The plant is red.", "answer": "red"}, **common
    )
    second = row(
        "q2",
        **{
            **common,
            "inputs": {"prompt": "Synthetic question.", "quote": "The plant is blue.", "answer": "red"},
            "gold_label": "unsupported",
        },
    )
    assert len(parse_gold_manifest(manifest(first, second)).test_items) == 2


@pytest.mark.parametrize(
    "changes",
    [
        {"head": "secret-head"},
        {"gold_label": "unregistered-class"},
        {"split": "development"},
        {"item_id": "../../private-person"},
        {"source_fingerprint": "a" * 63},
        {"source_fingerprint": "B" * 64},
        {"inputs": {"prompt": "private", "ai": True}},
        {"inputs": {"prompt": "  !"}},
        {"inputs": {"prompt": "\ud800"}},
        {"inputs": {"prompt": "x" * 4001}},
        {"reviewer_ids": ["r1", "r1"]},
    ],
)
def test_strict_types_bounds_and_errors_do_not_disclose_private_values(changes):
    with pytest.raises(ManifestError) as err:
        parse_gold_manifest(manifest(row(**changes)))
    assert not any(
        fragment in str(err.value) for fragment in ("secret-head", "unregistered-class", "private")
    )


def test_human_test_and_dev_need_attestation_and_synthetic_cannot_masquerade():
    for split in ("test", "dev"):
        items = (row(split=split), row("q2", reviewer_ids=["h2"])) if split == "dev" else (row(),)
        with pytest.raises(ManifestError, match="reviewer"):
            parse_gold_manifest(manifest(*items, evidence_kind="human_verified"))
    with pytest.raises(ManifestError, match="synthetic"):
        parse_gold_manifest(manifest(row(reviewer_ids=["h1"])))
    result = parse_gold_manifest(
        manifest(row(reviewer_ids=["h1"]), row("q2", "train"), evidence_kind="human_verified")
    )
    assert result.evidence_kind == "human_verified"


def test_no_test_denominator_and_unknown_top_level_rejected():
    with pytest.raises(ManifestError, match="test"):
        parse_gold_manifest(manifest(row(split="train")))
    with pytest.raises(ManifestError):
        parse_gold_manifest({**manifest(row()), "metadata": "sensitive"})
    with pytest.raises(ManifestError):
        parse_gold_manifest({**manifest(row()), "schema_version": True})


def test_json_duplicate_keys_bad_encoding_and_missing_file_refused_without_path(tmp_path):
    path = tmp_path / "named-private-user.json"
    with pytest.raises(ManifestError) as err:
        load_gold_manifest(path)
    assert path.name not in str(err.value)
    path.write_text('{"schema_version":1,"schema_version":1}', encoding="utf-8")
    with pytest.raises(ManifestError, match="duplicate"):
        load_gold_manifest(path)
    path.write_bytes(b"\xff")
    with pytest.raises(ManifestError, match="JSON"):
        load_gold_manifest(path)
    path.write_text(json.dumps(manifest(row())), encoding="utf-8")
    assert load_gold_manifest(path).test_items[0].item_id == "q1"
