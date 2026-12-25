"""Run the standalone benchmark through real sidecar decision code on synthetic inputs."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _row(index, head, label, inputs, **more):
    return {
        "item_id": f"q{index}",
        "group_id": f"synthetic-group{index}",
        "source_fingerprint": f"{index:064x}",
        "split": "test",
        "head": head,
        "gold_label": label,
        "reviewer_ids": [],
        "inputs": inputs,
        **more,
    }


def _run(tmp_path, rows, *, kind="synthetic"):
    manifest = {"schema_version": 1, "evidence_kind": kind, "items": rows}
    path = tmp_path / "private-local-gold.json"
    path.write_text(json.dumps(manifest), encoding="utf-8")
    source_dirs = ("tools/brain/src", "apps/sidecar/src")
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(str(ROOT / folder) for folder in source_dirs),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    result = subprocess.run(
        [sys.executable, "-m", "brain.bakeoff_cli", str(path)],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr
    return result


def test_bakeoff_cli_real_rules_use_all_five_heads_and_abstain_on_ambiguous_subject(tmp_path):
    result = _run(
        tmp_path,
        [
            _row(1, "directive", "discuss", {"prompt": "Discuss synthetic civics example"}),
            _row(2, "syllabus_node", "polity", {"prompt": "Synthetic polity example"}),
            _row(
                3,
                "grounded",
                "supported",
                {"prompt": "Synthetic plant question.", "quote": "The plant is green.", "answer": "green"},
            ),
            _row(
                4,
                "upsc_relevance",
                "4",
                {"prompt": "Synthetic court review exercise.", "topic": "court review"},
            ),
            _row(5, "trap_flag", "extreme_modifier", {"prompt": "All fictional birds fly."}),
            _row(6, "syllabus_node", "history", {"prompt": "Synthetic polity and history ties."}),
        ],
    )
    report = json.loads(result.stdout)
    scores = {stats["head"]: stats for stats in report["runs"][0]["heads"]}
    assert set(scores) == {"syllabus_node", "grounded", "upsc_relevance", "directive", "trap_flag"}
    assert scores["syllabus_node"]["answered"] == scores["syllabus_node"]["correct"] == 1
    assert all(stats["accuracy"] == 1.0 for head, stats in scores.items() if head != "syllabus_node")
    assert report["gold"]["unevaluated_heads"] == []
    assert "fictional birds" not in result.stdout + result.stderr


def test_bakeoff_cli_real_rules_result_is_aggregate_only(tmp_path):
    result = _run(
        tmp_path,
        [
            _row(
                1,
                "directive",
                "discuss",
                {"prompt": "Discuss private sentinel words."},
                item_id="private-item-id",
                group_id="private-group",
                reviewer_ids=["private-reviewer"],
            ),
        ],
        kind="human_verified",
    )
    report = json.loads(result.stdout)
    assert "private" not in result.stdout + result.stderr
    assert report["runs"][0]["contender"] == "rules"
    assert report["runs"][0]["heads"][0]["accuracy"] == 1
    assert report["runs"][0]["heads"][0]["ece"] is None
    assert report["adoption"]["service_eligible_for_review"] is False


def test_bakeoff_rule_comparator_receives_only_projected_directive_inputs(tmp_path):
    path = tmp_path / "private-gold.json"
    manifest = {
        "schema_version": 1,
        "evidence_kind": "synthetic",
        "items": [
            _row(
                1,
                "directive",
                "discuss",
                {
                    "prompt": "Discuss synthetic question.",
                    "topic": "GOLD discuss",
                    "quote": "GOLD discuss",
                    "answer": "GOLD discuss",
                },
            )
        ],
    }
    path.write_text(json.dumps(manifest), encoding="utf-8")
    script = """
import sys
from brain.bakeoff_cli import _rules_receipt
from brain.gold_manifest import load_gold_manifest
from jarvis.brain.decisions import DecisionClient
original = DecisionClient.decide
calls = []
def guarded(self, body):
    assert body.prompt == "Discuss synthetic question."
    assert not body.topic and not body.quote and not body.answer and not body.ai
    calls.append(1)
    return original(self, body)
DecisionClient.decide = guarded
receipt = _rules_receipt(load_gold_manifest(sys.argv[1]))
assert calls == [1]
assert receipt.predictions[0].predicted_class == "discuss"
"""
    source_dirs = ("tools/brain/src", "apps/sidecar/src")
    env = {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(str(ROOT / folder) for folder in source_dirs),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    result = subprocess.run(
        [sys.executable, "-c", script, str(path)],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0
