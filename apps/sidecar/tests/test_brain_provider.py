"""Central BrainProvider through a fake agy: registry, named templates, prechecks, no silent
fallback, quota asks, image exception, and study_llm wiring. No real Antigravity or network."""

import json
import sys
import threading
import time
from datetime import UTC, datetime

import pytest

from jarvis.brain import brain_provider as brain
from jarvis.brain.agent import plans
from jarvis.llm import policy
from jarvis.llm.client import AIUnavailable
from jarvis.llm.types import Image, Message
from jarvis.state import AppState

FAKE = """
import json, os, sys, time
from pathlib import Path
home = Path(__file__).parent
plan = json.loads((home / "plan.json").read_text("utf-8"))
with (home / "called.jsonl").open("a", encoding="utf-8") as log:
    log.write(json.dumps({"args": sys.argv[1:], "cwd": os.getcwd(), "env": sorted(os.environ)}) + "\\n")
args = sys.argv[1:]
if args == ["login", "--status"]:
    sys.exit(0 if plan.get("signed_in", True) else 1)
if args == ["usage", "--json"]:
    if plan.get("usage_fail"):
        print("private words, not json"); sys.exit(1)
    left = plan.get("percent_left", 72) / 100
    print(json.dumps({"command": {"name": "usage", "data": {"groups": [
        {"buckets": [{"id": "weekly", "remaining_fraction": left,
                      "reset_time": "2027-01-03T05:30:00+05:30"}]}]}}}))
    sys.exit(0)
if args[:1] != ["-p"] or args[2:] != ["--output-format", "json"]:
    sys.exit(2)
prompt = args[1]
mode = plan.get("mode", "ok")
if mode == "hang":
    time.sleep(30)
if mode == "fail":
    print("private failure quoting: " + prompt); sys.exit(3)
if mode == "garbage":
    print("not json at all"); sys.exit(0)
if mode == "slow":
    with (home / "spans.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps({"start": time.time()}) + "\\n")
    time.sleep(0.4)
    with (home / "spans.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps({"end": time.time()}) + "\\n")
if "answer" in plan:
    answer = plan["answer"]
elif '"topper_patterns"' in prompt:
    answer = {"summary": "Close.", "strengths": ["Structure"], "gaps": ["Examples"],
              "next_steps": ["Add data"], "topper_patterns": ["Intro, body, way forward"]}
elif '"relevant_ids"' in prompt:
    answer = {"relevant_ids": ["v2"], "reason": "It teaches the topic."}
elif '"explanation"' in prompt and '"key_points"' in prompt:
    answer = {"explanation": "Federalism divides power.", "key_points": ["Two levels"],
              "example": "Union and State lists."}
elif '"strengths"' in prompt:
    answer = {"summary": "Sound.", "strengths": ["Intro"], "gaps": ["Examples"],
              "next_steps": ["Add two examples"]}
elif '"options"' in prompt and '"source_quote"' in prompt:
    answer = {"question": "What divides power?", "options": ["Federalism", "A", "B", "C"],
              "answer_index": 0, "source_quote": "Federalism divides power",
              "explanation": "From the passage."}
else:
    answer = {"text": "Brain answer."}
if mode == "bad_schema":
    answer = {"text": 42, "extra": "nope"}
print(json.dumps({"response": json.dumps(answer), "usage": {"total_tokens": 7}}))
"""


def fake_agy(tmp_path, **plan):
    home = tmp_path / "agy-home"
    home.mkdir(exist_ok=True)
    (home / "plan.json").write_text(json.dumps(plan), "utf-8")
    script = home / "fake_agy.py"
    script.write_text(FAKE, "utf-8")
    if plans.WINDOWS:
        path = home / "agy.cmd"
        path.write_text(f'@"{sys.executable}" "{script}" %*\r\n')
    else:
        path = home / "agy"
        path.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')
        path.chmod(0o755)
    return path


def saved(path, **more):
    fields = {
        "path": str(path), "version": "1.6.4", "login": "plan",
        "checked_at": datetime.now(UTC), "checked": plans.fingerprint(str(path), "1.6.4"),
        "on": True,
    }
    return plans.Saved(**{**fields, **more})


def calls(tmp_path):
    log = tmp_path / "agy-home" / "called.jsonl"
    return [json.loads(line) for line in log.read_text("utf-8").splitlines()] if log.exists() else []


MATERIAL = {"material": json.dumps([{"role": "user", "content": "Federalism divides power."}])}
HEADLESS = [name for name in brain.FEATURES if brain.TASKS[name].route == "headless"]


def payload_for(name):
    if name == "topper_eval":
        return {
            "question": "Discuss federalism.", "user_answer": "It divides power.",
            "topper_answers": [{"name": "Topper A", "rank": 1, "text": "Intro, body, way forward."}],
        }
    return dict(MATERIAL)


def test_registry_covers_the_24_plan_features():
    assert len(brain.FEATURES) == 24
    assert set(brain.FEATURES) <= set(brain.TASKS)
    # Background sub-templates ride under features 22-23.
    assert {"answer_analysis", "video_relevance"} <= set(brain.TASKS)
    for legacy in ("ask", "mains_eval", "essay_eval", "ca_digest", "ca_quiz", "lecture_gate",
                   "application_mcq", "interview_eval", "telegram_channel_check", "candidate_hypothesis"):
        assert legacy in brain.LEGACY_TO_BRAIN


@pytest.mark.parametrize("name", HEADLESS)
def test_each_headless_template_runs_end_to_end(tmp_path, name):
    path = fake_agy(tmp_path)
    result = brain.BrainProvider(saved(path)).run(name, payload_for(name))
    assert result.source == "antigravity" and result.label == "Powered by Antigravity"
    assert result.tokens_total == 7 and result.data
    status, usage, task = calls(tmp_path)
    assert status["args"] == ["login", "--status"]  # sign-in precheck first
    assert usage["args"] == ["usage", "--json"]  # then usage, before spending any
    assert task["args"][0] == "-p" and task["args"][2:] == ["--output-format", "json"]
    assert "jarvis-plan-" in task["cwd"]  # empty folder of its own
    assert brain.TASKS[name].instruction.split(":")[0][:40] in task["args"][1]


@pytest.mark.parametrize("name,payload", [
    ("background_task", {"job": "concept_explanation", "payload": {"concept": "Federalism"}}),
    ("concept_explanation", {"concept": "Federalism", "context": "Polity"}),
    ("video_relevance", {"topic": "Federalism",
                         "videos": [{"id": "v1", "title": "Cooking"}, {"id": "v2", "title": "Basics"}]}),
    ("answer_analysis", {"question": "Discuss.", "answer": "It divides power."}),
])
def test_background_templates_run_through_the_brain(tmp_path, name, payload):
    path = fake_agy(tmp_path)
    # The background provider checks usage itself; it has no login-status call.
    result = brain.BrainProvider(saved(path)).run(name, payload)
    assert result.source == "antigravity" and result.data


def test_caller_schema_is_validated_and_bad_answers_discarded(tmp_path):
    schema = {"type": "object", "properties": {"answer": {"type": "string"}},
              "required": ["answer"], "additionalProperties": False}
    path = fake_agy(tmp_path, answer={"answer": "42"})
    result = brain.BrainProvider(saved(path)).run("ask_jarvis", MATERIAL, output_schema=schema)
    assert result.data == {"answer": "42"}
    path = fake_agy(tmp_path, answer={"answer": 42})
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path)).run("ask_jarvis", MATERIAL, output_schema=schema)
    assert caught.value.kind == "bad_response" and "another AI" in str(caught.value)


@pytest.mark.parametrize("mode", ["bad_schema", "garbage", "fail"])
def test_a_bad_answer_is_never_shown(tmp_path, mode):
    path = fake_agy(tmp_path, mode=mode)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path)).run("mains_eval", MATERIAL)
    assert "private" not in str(caught.value) and "Federalism" not in str(caught.value)


def test_quota_asks_and_never_falls_back_by_itself(tmp_path):
    path = fake_agy(tmp_path, percent_left=0)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path)).run("ca_digest", MATERIAL)
    assert caught.value.kind == "quota" and caught.value.ask_fallback
    assert "used up" in str(caught.value) and "Use another AI instead, or wait" in str(caught.value)
    assert [c["args"] for c in calls(tmp_path)] == [["login", "--status"], ["usage", "--json"]]


def test_explicit_fallback_only_when_the_caller_passes_one(tmp_path):
    path = fake_agy(tmp_path, percent_left=0)
    seen = []
    provider = brain.BrainProvider(
        saved(path), fallback=lambda name, given: seen.append(name) or {"text": "Other AI."}
    )
    result = provider.run("ca_digest", MATERIAL)
    assert result.source == "fallback" and result.label == "" and seen == ["ca_digest"]


@pytest.mark.parametrize("plan,more,kind", [
    ({"signed_in": False}, {}, "signed_out"),
    ({"usage_fail": True}, {}, "not_ready"),
    ({}, {"login": "out"}, "not_ready"),
    ({}, {"on": False}, "not_ready"),
    ({}, {"checked": None}, "not_ready"),
])
def test_not_ready_stops_before_the_task(tmp_path, plan, more, kind):
    path = fake_agy(tmp_path, **plan)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path, **more)).run("ask_jarvis", MATERIAL)
    assert caught.value.kind == kind
    assert all(c["args"][:1] != ["-p"] for c in calls(tmp_path))


def test_not_connected_and_unknown_task_never_start_agy(tmp_path):
    path = fake_agy(tmp_path)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(None).run("ask_jarvis", MATERIAL)
    assert caught.value.kind == "not_connected"
    with pytest.raises(ValueError):
        brain.BrainProvider(saved(path)).run("write_anything", {"prompt": "free-form"})
    with pytest.raises(ValueError):
        brain.BrainProvider(saved(path)).run("ask_jarvis", {"material": "x", "token": "nope"})
    assert calls(tmp_path) == []


def test_input_is_one_argument_never_a_shell_and_no_secret_passes(tmp_path, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "secret-value")
    path = fake_agy(tmp_path)
    evil = {"material": "$(touch pwned.txt); `touch pwned2.txt`"}
    result = brain.BrainProvider(saved(path)).run("ask_jarvis", evil)
    assert result.source == "antigravity"
    task = calls(tmp_path)[-1]
    assert "pwned" in task["args"][1] and not list(tmp_path.rglob("pwned*.txt"))
    assert "GOOGLE_API_KEY" not in task["env"]
    provider = brain.BrainProvider(saved(path), secrets=("secret-value",))
    with pytest.raises(brain.BrainUnavailable) as caught:
        provider.run("ask_jarvis", {"material": "my key is secret-value"})
    assert caught.value.kind == "contains_secret"


def test_transcribe_image_is_the_named_old_route_exception(tmp_path):
    """Fake-agy probe result: no image input is offered to the brain at all. Headless agy has no
    documented image argument here, and a file path would need its locked file tools, so the
    template refuses and the old vision ladder keeps the feature until a real agy verifies it."""
    path = fake_agy(tmp_path)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path)).run("transcribe_image", {"note": "handwriting"})
    assert caught.value.kind == "unsupported_image"
    assert calls(tmp_path) == []  # agy never started; no path, no bytes, no tool unlock


def test_acp_tasks_name_their_route_and_delegate_when_given_a_runner(tmp_path):
    path = fake_agy(tmp_path)
    with pytest.raises(brain.BrainUnavailable) as caught:
        brain.BrainProvider(saved(path)).run("agent_chat", MATERIAL)
    assert caught.value.kind == "acp_route"
    provider = brain.BrainProvider(
        saved(path), acp_runner=lambda name, given: {"text": f"{name} over ACP"}
    )
    assert provider.run("build_mod", {"requirement": "A timer"}).data == {"text": "build_mod over ACP"}
    assert calls(tmp_path) == []


def test_timeout_and_bounded_queue(tmp_path):
    path = fake_agy(tmp_path, mode="hang")
    started = time.monotonic()
    with pytest.raises(brain.BrainUnavailable):
        brain.BrainProvider(saved(path), timeout=1).run("ask_jarvis", MATERIAL)
    assert time.monotonic() - started < 10

    path = fake_agy(tmp_path, mode="slow")
    results, errors = [], []

    def work():
        try:
            results.append(brain.BrainProvider(saved(path)).run("ask_jarvis", MATERIAL))
        except Exception as error:  # noqa: BLE001 - reported by the assert below
            errors.append(error)

    threads = [threading.Thread(target=work) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    assert not errors and len(results) == 4
    spans = [json.loads(line) for line in (tmp_path / "agy-home" / "spans.jsonl").read_text().splitlines()]
    depth = peak = 0
    for span in spans:
        depth += 1 if "start" in span else -1
        peak = max(peak, depth)
    assert peak <= 2  # bounded queue, not a call-count limit: all four still ran


# --- study_llm wiring -----------------------------------------------------------------------------


def state_with_brain(tmp_path, **plan):
    path = fake_agy(tmp_path, **plan)
    state = AppState.create()
    with state.lock:
        plans.save(state.conn, "google", saved(path))
    return state


SCHEMA = {"type": "object", "properties": {"answer": {"type": "string"}},
          "required": ["answer"], "additionalProperties": False}
ASK = [Message("system", "Answer from the material."), Message("user", "What is federalism?")]


@pytest.mark.parametrize("task", ["ask", "mains_eval", "essay_eval", "ca_digest", "ca_quiz",
                                  "mains_question", "distractor_draft", "weekly_review",
                                  "telegram_channel_check", "candidate_hypothesis"])
def test_study_features_run_on_the_brain_when_switched_on(tmp_path, task):
    state = state_with_brain(tmp_path, answer={"answer": "Brain did it."})
    result = state.study_llm(task, ASK, json_schema=SCHEMA, context_pack=False)
    assert result.provider == "antigravity" and result.model == "Powered by Antigravity"
    assert result.data == {"answer": "Brain did it."}
    assert calls(tmp_path)[-1]["args"][:1] == ["-p"]


def test_lecture_and_method_tasks_use_their_own_templates(tmp_path):
    state = state_with_brain(tmp_path, answer={"answer": "ok"})
    state.study_llm("ask", ASK, json_schema=SCHEMA, context_pack=False, brain_task="lecture_task")
    assert "Judge or answer about these lectures" in calls(tmp_path)[-1]["args"][1]
    state.study_llm("mains_eval", ASK, json_schema=SCHEMA, context_pack=False,
                    brain_task="mains_method")
    assert "answer-writing drill" in calls(tmp_path)[-1]["args"][1]


def test_brain_quota_asks_instead_of_silent_ladder(tmp_path):
    state = state_with_brain(tmp_path, percent_left=0)
    with pytest.raises(AIUnavailable) as caught:
        state.study_llm("mains_eval", ASK, json_schema=SCHEMA, context_pack=False)
    assert caught.value.reason == "brain_quota"
    assert "Use another AI instead, or wait" in caught.value.message
    assert all(c["args"][:1] != ["-p"] for c in calls(tmp_path))


def test_explicit_fallback_and_image_and_offline_and_off(tmp_path):
    state = state_with_brain(tmp_path, answer={"answer": "Brain."})
    # Owner explicitly chose another AI: the ladder runs (and here finds no usable provider).
    with pytest.raises(AIUnavailable) as caught:
        state.study_llm("ask", ASK, json_schema=SCHEMA, context_pack=False, use_fallback=True)
    assert caught.value.reason != "brain_quota" and calls(tmp_path) == []
    # Image messages keep the old vision route; agy never starts.
    photo = [Message("user", "Read that", (Image("image/png", b"\x89PNG\r\n\x1a\n" + b"0" * 32),))]
    with pytest.raises(AIUnavailable):
        state.study_llm("ask", photo, json_schema=SCHEMA, context_pack=False)
    assert calls(tmp_path) == []
    # Offline and off kill switches win over the brain, with no silent ladder either.
    with state.lock:
        policy.save(state.conn, policy.PolicyData(mode="online", offline=True))
    with pytest.raises(AIUnavailable) as caught:
        state.study_llm("ask", ASK, json_schema=SCHEMA, context_pack=False)
    assert caught.value.reason == "offline" and calls(tmp_path) == []
    with state.lock:
        policy.save(state.conn, policy.PolicyData(mode="off"))
    with pytest.raises(AIUnavailable) as caught:
        state.study_llm("ask", ASK, json_schema=SCHEMA, context_pack=False)
    assert caught.value.reason == "off" and calls(tmp_path) == []


def test_brain_off_means_the_old_ladder(tmp_path):
    state = AppState.create()
    assert not state.brain_selected
    with pytest.raises(AIUnavailable):
        state.study_llm("ask", ASK, json_schema=SCHEMA, context_pack=False)
    assert calls(tmp_path) == []


def test_no_schema_text_is_unwrapped(tmp_path):
    state = state_with_brain(tmp_path)  # fake answers {"text": "Brain answer."}
    result = state.study_llm("ask", ASK, context_pack=False, brain_task="lecture_task")
    assert result.text == "Brain answer." and result.data is None
