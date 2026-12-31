"""Background agent tasks through a fake agy: fixed argv, no shell, usage pre-check, one at a time,
schema-validated results and a clear fallback. No real Antigravity, account or network."""

import json
import sys
import threading
import time
from datetime import UTC, datetime

import pytest

from jarvis.brain.agent import antigravity_tasks as tasks
from jarvis.brain.agent import plans

FAKE = """
import json, os, sys, time
from pathlib import Path
home = Path(__file__).parent
plan = json.loads((home / "plan.json").read_text("utf-8"))
with (home / "called.jsonl").open("a", encoding="utf-8") as log:
    log.write(json.dumps({"args": sys.argv[1:], "cwd": os.getcwd(), "env": sorted(os.environ)}) + "\\n")
args = sys.argv[1:]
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
if mode == "huge":
    print("x" * 300000); sys.exit(0)
if mode == "fail":
    print("private failure quoting: " + prompt); sys.exit(3)
if mode == "garbage":
    print("not json at all"); sys.exit(0)
if "Analyse this UPSC practice answer" in prompt:
    answer = {"summary": "Sound structure.", "strengths": ["Clear intro"],
              "gaps": ["No examples"], "next_steps": ["Add two examples"]}
elif "Judge which of these videos" in prompt:
    ids = plan.get("relevant_ids", ["v2"])
    answer = {"relevant_ids": ids, "reason": "It teaches the topic."}
else:
    answer = {"explanation": "Federalism divides power.", "key_points": ["Two levels"],
              "example": "Union and State lists."}
if mode == "bad_schema":
    answer = {"summary": 42, "extra": "nope"}
if mode == "slow":
    with (home / "spans.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps({"start": time.time()}) + "\\n")
    time.sleep(0.4)
    with (home / "spans.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps({"end": time.time()}) + "\\n")
print(json.dumps({"response": json.dumps(answer), "usage": {"total_tokens": 42}}))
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
        "path": str(path),
        "version": "1.6.4",
        "login": "plan",
        "checked_at": datetime.now(UTC),
        "checked": plans.fingerprint(str(path), "1.6.4"),
        "on": True,
    }
    return plans.Saved(**{**fields, **more})


def calls(tmp_path):
    log = tmp_path / "agy-home" / "called.jsonl"
    return [json.loads(line) for line in log.read_text("utf-8").splitlines()] if log.exists() else []


JOBS = [
    ("answer_analysis", {"question": "Discuss federalism.", "answer": "It divides power..."}),
    (
        "video_relevance",
        {
            "topic": "Federalism",
            "videos": [{"id": "v1", "title": "Cooking"}, {"id": "v2", "title": "Federalism basics"}],
        },
    ),
    ("concept_explanation", {"concept": "Federalism", "context": "Indian polity"}),
]


@pytest.mark.parametrize("job,payload", JOBS)
def test_each_named_job_runs_headless_and_returns_validated_result(tmp_path, job, payload):
    path = fake_agy(tmp_path)
    result = tasks.AntigravityTaskProvider(saved(path)).run(job, payload)
    assert result.source == "antigravity" and result.tokens_total == 42
    assert result.data.model_dump()  # schema-validated, of the job's own shape
    usage_call, task_call = calls(tmp_path)
    assert usage_call["args"] == ["usage", "--json"]  # pre-check first
    assert task_call["args"][0] == "-p" and task_call["args"][2:] == ["--output-format", "json"]
    assert "jarvis-plan-" in task_call["cwd"]  # an empty folder of its own
    assert json.dumps(payload) in task_call["args"][1] or payload.get("concept", "") in task_call["args"][1]


def test_input_is_one_argument_never_a_shell_command(tmp_path, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "secret-value")
    path = fake_agy(tmp_path)
    evil = "$(touch pwned.txt); `touch pwned2.txt`"
    result = tasks.AntigravityTaskProvider(saved(path)).run("concept_explanation", {"concept": evil})
    assert result.source == "antigravity"
    task_call = calls(tmp_path)[1]
    assert evil in task_call["args"][1]  # inside the one task argument, as JSON text
    assert not list(tmp_path.rglob("pwned*.txt"))
    assert "GOOGLE_API_KEY" not in task_call["env"]  # no key or token is passed on


def test_unknown_job_and_bad_input_never_start_agy(tmp_path):
    path = fake_agy(tmp_path)
    provider = tasks.AntigravityTaskProvider(saved(path))
    with pytest.raises(ValueError):
        provider.run("write_anything", {"prompt": "free-form"})
    with pytest.raises(ValueError):
        provider.run("concept_explanation", {"concept": "x", "token": "nope"})
    assert calls(tmp_path) == []


@pytest.mark.parametrize(
    "more,said",
    [
        ({"login": "out"}, "Sign in to Antigravity"),
        ({"on": False}, "Switch on Antigravity"),
        ({"checked": None}, "lock test"),
        ({"version": "1.0.0"}, "Update Antigravity"),
    ],
)
def test_not_ready_means_fallback_message_and_no_run(tmp_path, more, said):
    path = fake_agy(tmp_path)
    with pytest.raises(tasks.TaskUnavailable) as caught:
        tasks.AntigravityTaskProvider(saved(path, **more)).run(*JOBS[2])
    assert caught.value.kind == "not_ready"
    assert said in str(caught.value) and "Gemini key, Ollama or OmniRoute" in str(caught.value)
    assert calls(tmp_path) == []


def test_quota_used_up_or_usage_unreadable_stops_before_the_job(tmp_path):
    for plan, kind in (({"percent_left": 0}, "quota"), ({"usage_fail": True}, "not_ready")):
        path = fake_agy(tmp_path, **plan)
        with pytest.raises(tasks.TaskUnavailable) as caught:
            tasks.AntigravityTaskProvider(saved(path)).run(*JOBS[2])
        assert caught.value.kind == kind
        assert "Gemini key, Ollama or OmniRoute" in str(caught.value)
        assert [c["args"] for c in calls(tmp_path)] == [["usage", "--json"]]  # job never started
        (tmp_path / "agy-home" / "called.jsonl").unlink()


@pytest.mark.parametrize("mode", ["bad_schema", "garbage", "fail"])
def test_a_bad_answer_is_discarded_never_shown(tmp_path, mode):
    path = fake_agy(tmp_path, mode=mode)
    with pytest.raises(tasks.TaskUnavailable) as caught:
        tasks.AntigravityTaskProvider(saved(path)).run(*JOBS[0])
    assert "private" not in str(caught.value) and "Discuss federalism" not in str(caught.value)


def test_a_video_that_was_not_in_the_list_is_discarded(tmp_path):
    path = fake_agy(tmp_path, relevant_ids=["invented"])
    with pytest.raises(tasks.TaskUnavailable) as caught:
        tasks.AntigravityTaskProvider(saved(path)).run(*JOBS[1])
    assert caught.value.kind == "bad_response"


def test_timeout_and_output_cap_end_the_run(tmp_path):
    path = fake_agy(tmp_path, mode="hang")
    started = time.monotonic()
    with pytest.raises(tasks.TaskUnavailable):
        tasks.AntigravityTaskProvider(saved(path), timeout=1).run(*JOBS[2])
    assert time.monotonic() - started < 10
    path = fake_agy(tmp_path, mode="huge")
    with pytest.raises(tasks.TaskUnavailable):
        tasks.AntigravityTaskProvider(saved(path), max_output=1024).run(*JOBS[2])


def test_fallback_route_produces_the_result_when_antigravity_cannot(tmp_path):
    path = fake_agy(tmp_path, percent_left=0)
    seen = {}

    def fallback(job, given):
        seen.update(job=job, concept=given.concept)
        return {"explanation": "From the fallback.", "key_points": [], "example": ""}

    result = tasks.AntigravityTaskProvider(saved(path), fallback=fallback).run(*JOBS[2])
    assert result.source == "fallback" and result.data.explanation == "From the fallback."
    assert seen == {"job": "concept_explanation", "concept": "Federalism"}


def test_stopped_does_not_fall_back(tmp_path):
    path = fake_agy(tmp_path)
    provider = tasks.AntigravityTaskProvider(
        saved(path), stopped=lambda: True, fallback=lambda job, given: {}
    )
    with pytest.raises(tasks.TaskUnavailable) as caught:
        provider.run(*JOBS[2])
    assert caught.value.kind == "stopped"


def test_only_one_background_task_runs_at_a_time(tmp_path):
    path = fake_agy(tmp_path, mode="slow")
    results, errors = [], []

    def work():
        try:
            results.append(tasks.AntigravityTaskProvider(saved(path)).run(*JOBS[2]))
        except Exception as error:  # noqa: BLE001 - reported by the assert below
            errors.append(error)

    threads = [threading.Thread(target=work) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    assert not errors and len(results) == 2
    spans = [json.loads(line) for line in (tmp_path / "agy-home" / "spans.jsonl").read_text().splitlines()]
    assert [sorted(span) for span in spans] == [["start"], ["end"], ["start"], ["end"]]  # never overlapped
