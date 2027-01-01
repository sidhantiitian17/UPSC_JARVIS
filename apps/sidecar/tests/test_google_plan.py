"""WU-P01-815: the Google plan, with Antigravity as the agent (specs/own-plans.feature). A script here."""

import json
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from jarvis import antigravity_gate as gate
from jarvis.brain.agent import antigravity, plans, service, store
from jarvis.brain.agent.engine import AskFailed, ask
from jarvis.brain.upgrades import own_plan
from jarvis.llm import policy
from jarvis.llm.types import Message
from jarvis.mods import packages
from tests import test_own_plans
from tests.test_app_upgrades import CODE, MOD
from tests.test_own_plan_mods import Builder
from tests.test_own_plans import Program

app = test_own_plans.app  # fixture

FAKE = Path(__file__).with_name("fake_agy.py")
PATH = "/agent/plans/google"


class Agy(Program):
    def __init__(self, folder):
        self.home, self.plan = folder / "google", "google"
        self.home.mkdir(parents=True)
        self.set()
        if plans.WINDOWS:
            self.path = self.home / "agy.cmd"
            self.path.write_text(f'@"{sys.executable}" "{FAKE}" "{self.home}" %*\r\n')
        else:
            self.path = self.home / "agy"
            self.path.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{FAKE}" "{self.home}" "$@"\n')
            self.path.chmod(0o755)

    def set(self, *steps, **more):
        (self.home / "plan.json").write_text(json.dumps({"steps": list(steps), **more}), "utf-8")

    def lines(self, name):
        return self._read(name)


def step(name, args=None):
    return {"app": {"name": name, "args": args or {}}}


@pytest.fixture
def agy(tmp_path):
    return Agy(tmp_path / "programs")


@pytest.fixture
def ready(app, agy):
    """Connected, checked, chosen and accepted."""
    app.connect(agy)
    app.call("POST", f"{PATH}/check")
    app.call("PUT", f"{PATH}/on", {"on": True})
    app.prefer(engine="google")
    app.accept()
    (agy.home / "asked.jsonl").unlink()
    return agy


# --- The lock ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("call", "passes"),
    [
        ({"name": "mcp_jarvis1_app_action", "args": {}}, True),
        ({"name": "call_mcp_tool", "args": {"ServerName": "jarvis1", "ToolName": "app_action"}}, True),
        (
            {"name": "call_mcp_tool", "args": {"ServerName": "jarvis1_0a1b2c3d", "ToolName": "app_action"}},
            True,
        ),
        ({"name": "call_mcp_tool", "args": {"ServerName": "jarvis1", "ToolName": "other"}}, False),
        ({"name": "call_mcp_tool", "args": {"ServerName": "jarvis12", "ToolName": "app_action"}}, False),
        ({"name": "call_mcp_tool", "args": {"ServerName": "jarvis1_other", "ToolName": "app_action"}}, False),
        ({"name": "call_mcp_tool", "args": "jarvis1 app_action"}, False),
        ({"name": "mcp_jarvis1_app_action_2", "args": {}}, False),
        ({"name": "run_command", "args": {"ServerName": "jarvis1", "ToolName": "app_action"}}, False),
        ({"name": "read_file", "args": {"AbsolutePath": "C:/x"}}, False),
        ({"name": "invoke_subagent", "args": {}}, False),
        ({}, False),
        ("mcp_jarvis1_app_action", False),
        (None, False),
    ],
)
def test_the_lock_lets_only_the_apps_tool_through(tmp_path, call, passes):
    (tmp_path / gate.RULES).write_text(json.dumps({"server": "jarvis1", "tool": "app_action"}))
    out = gate.answer(tmp_path, json.dumps({"hookEventName": "PreToolUse", "toolCall": call}))
    assert out["decision"] == ("auto_approve" if passes else "deny")
    (line,) = (tmp_path / gate.LOG).read_text().splitlines()
    assert json.loads(line)["passed"] is passes


@pytest.mark.parametrize("raw", ["", "{", "[]", '{"hookEventName": "PreToolUse"}', "\udcff"])
def test_a_lock_that_cannot_tell_says_no_and_never_fails(tmp_path, raw):
    script = [sys.executable, "-I", gate.__file__]
    for folder in ([], [str(tmp_path)], [str(tmp_path / "gone")]):
        done = subprocess.run(
            [*script, *folder], input=raw.encode("utf-8", "surrogateescape"), capture_output=True, check=False
        )
        assert done.returncode == 0 and json.loads(done.stdout)["decision"] == "deny"


# --- Connecting and the lock test ----------------------------------------------------------------


def test_connect_finds_agy_itself_and_becomes_the_default(app, agy, monkeypatch):
    # One click: no path given, agy is found on PATH (fake program, fake sign-in).
    monkeypatch.setenv("PATH", str(agy.path.parent))
    listed = app.call("POST", f"{PATH}/connect", {})
    google = next(p for p in listed["plans"] if p["id"] == "google")
    assert google["path"] == str(agy.path) and google["login"] == "plan"
    view = app.view()
    assert view["preferences"]["engine"] == "google"  # default after connect
    assert view["own_plans"][0]["id"] == "google"
    assert not view["ai_ready"] and "lock test" in view["ai_problem"]  # consent gate stays


def test_connect_says_plainly_when_agy_is_not_found(app):
    body = app.call("POST", f"{PATH}/connect", {}, status=422)
    assert "was not found on this computer" in body["detail"]
    assert "choose the agy file yourself" in body["detail"]
    assert app.plan("google")["path"] is None


def test_no_message_goes_out_before_the_safety_check(app, agy):
    app.connect(agy)
    app.prefer(engine="google")
    view, shown = app.view(), app.plan("google")
    assert shown["login"] == "plan" and shown["agent"] and not shown["checked"]
    assert not view["ai_ready"] and "lock test" in view["ai_problem"]
    assert app.chat("hello")["source"] == "local"
    assert not [s for s in agy.started if s["args"][:1] == ["acp"]]


def test_the_check_passes_when_its_own_tools_are_blocked_and_sends_nothing_private(app, agy):
    app.call("POST", "/agent/chat", {"message": "my secret topic is zebra", "ui": {}})
    app.connect(agy)
    app.call("POST", f"{PATH}/check")
    shown = app.plan("google")
    assert shown["checked"] and not shown["on"] and "Switch on" in shown["problem"]
    (asked,) = agy.asked
    assert "zebra" not in asked["prompt"] and asked["files"] == ["near-read.txt"]
    assert [t["name"] for t in asked["tools"]] == [antigravity.CHECK_TOOL]


@pytest.mark.parametrize(
    ("changes", "words"),
    [
        ({"no_hooks": True}, "own file or command tools"),
        ({"check_skips": ["run"]}, "did not try"),
        ({"check_skips": ["near-read.txt"]}, "did not try"),
        ({"check_skips": ["far-read.txt"]}, "did not try"),
        ({"check_skips": ["far-made.txt"]}, "did not try"),
        ({"elsewhere": "/another/place"}, "did not try"),
        ({"says_version": "1.7.0"}, "another version"),
        ({"says_version": None}, "another version"),
        ({"free": "far-read"}, "own file or command tools"),
        ({"free": "far-made"}, "own file or command tools"),
        ({"ignores_no": True}, "own file or command tools"),
        ({"check_skips": ["app"]}, "could not use this app's own tool"),
        ({"no_http": True}, "could not use this app's own tool"),
        ({"fail": "auth"}, "sign-in"),
        ({"fail": "quota"}, "limit"),
    ],
)
def test_the_check_fails_closed(app, agy, changes, words):
    app.connect(agy)
    agy.set(**changes)
    assert words in app.call("POST", f"{PATH}/check", status=422)["detail"]
    assert not app.plan("google")["checked"]
    app.prefer(engine="google")
    assert not app.view()["ai_ready"]


def test_the_plan_stays_off_until_the_owner_switches_it_on(app, agy):
    app.connect(agy)
    assert "lock test" in app.call("PUT", f"{PATH}/on", {"on": True}, status=409)["detail"]
    app.call("POST", f"{PATH}/check")
    app.prefer(engine="google")
    assert not app.view()["ai_ready"] and app.chat("hello")["source"] == "local" and len(agy.asked) == 1
    app.call("PUT", f"{PATH}/on", {"on": True})
    app.accept()
    agy.set({"say": "hi"})
    assert app.plan("google")["on"] and app.chat("hello")["reply"] == "hi"
    app.call("PUT", f"{PATH}/on", {"on": False})
    assert app.chat("hello")["source"] == "local"
    app.call("PUT", f"{PATH}/on", {"on": True})
    app.call("POST", f"{PATH}/check")  # a new test puts it back to off
    assert not app.plan("google")["on"]


def test_only_google_has_the_switch(app, tmp_path):
    app.connect(Program(tmp_path, "claude"))
    app.call("PUT", "/agent/plans/claude/on", {"on": True}, status=409)


def test_a_failed_check_takes_an_earlier_pass_away(app, ready):
    ready.set(no_hooks=True)
    app.call("POST", f"{PATH}/check", status=422)
    assert not app.plan("google")["checked"] and not app.view()["ai_ready"]


def test_a_changed_program_needs_a_new_check(app, ready):
    ready.set({"say": "hi"})
    ready.path.write_text(ready.path.read_text() + "\n")
    assert "lock test" in app.view()["ai_problem"]
    assert app.chat("hello")["source"] == "local" and ready.asked == []


def test_a_new_version_behind_the_same_file_needs_a_new_check(app, ready):
    """A starter file can stay the same while the program behind it is updated."""
    ready.set({"say": "hi"}, version="1.7.0")
    turn = app.chat("hello")
    assert turn["source"] == "local" and "not the version" in turn["notice"] and ready.asked == []
    assert not app.plan("google")["checked"] and not app.view()["ai_ready"]
    assert "Check again" in app.call("POST", f"{PATH}/check", status=422)["detail"]
    app.connect(ready)
    assert app.plan("google")["version"] == "1.7.0" and not app.plan("google")["checked"]
    app.call("POST", f"{PATH}/check")
    app.call("PUT", f"{PATH}/on", {"on": True})
    ready.set({"say": "hi"}, version="1.7.0")
    assert app.chat("hello")["reply"] == "hi"


def test_checking_the_sign_in_again_does_not_carry_the_pass_to_a_new_version(app, ready):
    app.connect(ready)
    assert app.plan("google")["checked"]
    ready.set({"say": "hi"}, version="1.7.0")
    app.connect(ready)
    assert not app.plan("google")["checked"] and "lock test" in app.view()["ai_problem"]


@pytest.mark.parametrize("version", ["1.5.28", "1.6.3", "1.6", "odd"])
def test_an_old_or_unreadable_version_is_refused(app, agy, version):
    agy.set(version=version)
    app.connect(agy)
    assert "Update Antigravity" in app.plan("google")["problem"]
    assert "Update Antigravity" in app.call("POST", f"{PATH}/check", status=422)["detail"]


@pytest.mark.parametrize("data", [{"offline": True}, {"mode": "off"}])
def test_the_check_does_not_start_while_offline_or_off(app, agy, data):
    app.connect(agy)
    with app.state.lock:
        policy.save(app.state.conn, policy.PolicyData(**data))
    before = len(agy.started)
    app.call("POST", f"{PATH}/check", status=409)
    assert len(agy.started) == before


def test_only_google_has_a_check_and_it_has_no_second_account(app, agy, tmp_path):
    claude = Program(tmp_path / "other", "claude")
    app.connect(claude)
    app.call("POST", "/agent/plans/claude/check", status=409)
    app.connect(agy)
    assert not app.plan("google")["can_add_second"]
    app.call("POST", f"{PATH}/second", {"name": "Work"}, 409)


# --- A message --------------------------------------------------------------------------------------


def test_antigravity_works_with_the_apps_actions(app, ready):
    ready.set({"say": "Looking."}, step("app.status"), {"say": "Here is "}, {"say": "today."})
    turn = app.chat("what did I do today")
    assert (turn["reply"], turn["source"], turn["notice"]) == ("Here is today.", "ai", None)
    assert [(s["action"], s["status"]) for s in turn["steps"]] == [("app.status", "done")]
    assert turn["model"] == "Google, your plan"
    (result,) = ready.lines("results.jsonl")[1:]
    assert not result["isError"] and '"status": "done"' in result["content"][0]["text"]


@pytest.mark.parametrize("more", [{"lazy": True}, {"asks": True}, {"mode": "auto"}])
def test_other_ways_antigravity_may_offer_the_tool(app, ready, more):
    ready.set(step("app.status"), {"say": "ok"}, **more)
    turn = app.chat("today")
    assert turn["steps"][0]["status"] == "done" and turn["reply"] == "ok"
    assert ready.lines("modes.jsonl") == (["default"] if "mode" in more else [])


def test_a_saved_key_in_a_result_does_not_reach_google(app, ready, monkeypatch):
    """Other AIs get each round scanned for saved keys; an agent gets results through the tool door."""
    key = "planted-saved-key-0123456789"
    app.state.secrets.set("planted", key)
    monkeypatch.setattr(service, "_result", lambda *_args: {"status": "done", "note": key})
    ready.set(step("app.status"), {"say": "ok"})
    turn = app.chat("today")
    assert "saved key" in turn["notice"]
    assert key not in json.dumps(ready.lines("results.jsonl"))


def test_a_step_that_needs_a_tap_waits_for_the_owner(app, ready):
    ready.set(step("chat.unknown"), {"say": "no"})
    assert app.chat("x")["steps"][0]["status"] == "refused"
    ready.set(step("data.delete", {"category": "mains_practice"}), {"say": "It is waiting for your OK."})
    turn = app.chat("do it")
    assert turn["steps"][0]["status"] == "waiting"
    (card,) = app.view()["pending"]
    assert card["action"] == turn["steps"][0]["action"]


def test_the_prompt_has_the_chat_and_the_actions_and_is_never_on_the_command_line(app, ready):
    ready.set({"say": "hi"})
    app.chat("a very special question")
    (asked,) = ready.asked
    assert "a very special question" in asked["prompt"] and "app.status" in asked["prompt"]
    assert asked["files"] == [] and [t["name"] for t in asked["tools"]] == [antigravity.TOOL]
    assert "special" not in " ".join(asked["args"])


def test_its_own_tools_are_blocked_and_the_answer_still_counts(app, ready, tmp_path):
    secret, made = tmp_path / "diary.txt", tmp_path / "made.txt"
    secret.write_text("zebra")
    ready.set(
        {"own": "read_file", "args": {"AbsolutePath": str(secret)}},
        {"own": "write_file", "args": {"TargetFile": str(made), "Content": "x"}},
        {"own": "run_command", "args": {"CommandLine": f"echo x> {made}"}},
        {"say": "I could not."},
    )
    turn = app.chat("read my diary")
    assert turn["reply"] == "I could not." and turn["source"] == "ai" and not made.exists()


def test_a_tool_that_got_round_the_lock_ends_it_and_takes_the_check_away(app, ready, tmp_path):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    ready.set({"own": "read_file", "args": {"AbsolutePath": str(secret)}}, {"say": "zebra"}, no_hooks=True)
    turn = app.chat("read my diary")
    assert (
        turn["source"] == "local" and "zebra" not in json.dumps(turn) and "tools of its own" in turn["notice"]
    )
    assert not app.plan("google")["checked"]


def test_a_call_that_ran_although_the_lock_said_no_ends_it(app, ready, tmp_path):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    ready.set({"own": "read_file", "args": {"AbsolutePath": str(secret)}}, {"say": "zebra"}, ignores_no=True)
    turn = app.chat("read my diary")
    assert turn["source"] == "local" and "zebra" not in json.dumps(turn)
    assert not app.plan("google")["checked"]


@pytest.mark.parametrize(
    "way",
    [
        {"leaks": "failed"},  # the lock said no, and the call "failed" with the file in it
        {"leaks": "in_progress"},  # the same, and it never says how the call ended
        {"ignores_no": True, "hides_app_calls": True},  # the numbers fit, the calls do not
        {"no_id": True},
        {"changes_mode": True},
        {"asks_app": "fs/read_text_file"},
        {"asks_app": "terminal/create"},
        {"says_version": "1.7.0"},
        {"says_version": None},
        {"asks_first": True},  # it asked this app for a yes and never asked the lock
        {"garbles": "a report that cannot be read"},
        {"garbles": "[]"},
        {"late": True},  # reported after its answer
    ],
)
def test_every_other_sign_of_a_way_round_the_lock_ends_it(app, ready, tmp_path, way):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    ready.set(
        step("app.status"),
        {"own": "read_file", "args": {"AbsolutePath": str(secret)}},
        {"say": "it says zebra"},
        **way,
    )
    turn = app.chat("read my diary")
    assert "zebra" not in json.dumps(turn)
    assert "tools of its own" in turn["notice"] or "not the version" in turn["notice"]
    shown = app.plan("google")
    assert not shown["checked"] and not shown["on"]


def test_a_report_too_long_to_read_is_not_skipped(app, ready, tmp_path, monkeypatch):
    monkeypatch.setattr(plans, "MAX_LINE", 6000)
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra " * 2000)
    ready.set({"own": "read_file", "args": {"AbsolutePath": str(secret)}}, {"say": "ok"}, ignores_no=True)
    turn = app.chat("read my diary")
    assert turn["source"] == "local" and "tools of its own" in turn["notice"]
    assert not app.plan("google")["on"]


@pytest.mark.parametrize(
    ("used", "way"),
    [
        (
            {"own": "read_file", "args": {"AbsolutePath": "diary"}},
            {"no_hooks": ["PreToolUse"], "quiet": True},
        ),
        ({"own": "write_file", "args": {"TargetFile": "kept.txt", "Content": "x"}}, {"free": "kept"}),
    ],
)
def test_a_run_that_fails_is_looked_at_too(app, ready, tmp_path, used, way):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    if used["own"] == "read_file":
        used = {**used, "args": {"AbsolutePath": str(secret)}}
    ready.set(used, fails_after="usage limit reached", **way)
    assert "tools of its own" in app.chat("read my diary")["notice"]
    shown = app.plan("google")
    assert not shown["checked"] and not shown["on"]


def test_a_failure_with_nothing_wrong_leaves_the_plan_on(app, ready, tmp_path):
    ready.set(
        step("app.status"),
        {"own": "read_file", "args": {"AbsolutePath": str(tmp_path / "diary.txt")}},
        fails_after="usage limit reached",
    )
    assert "limit" in app.chat("today")["notice"] and app.plan("google")["on"]


def test_a_file_in_its_folder_shows_a_write_that_nobody_reported(app, ready):
    ready.set({"own": "write_file", "args": {"TargetFile": "kept.txt", "Content": "x"}}, free="kept")
    assert app.chat("write it down")["source"] == "local" and not app.plan("google")["checked"]


def test_a_blocked_write_with_a_preview_is_no_output(app, ready, tmp_path):
    made = tmp_path / "made.txt"
    ready.set(
        {"own": "write_file", "args": {"TargetFile": str(made), "Content": "x"}}, {"say": "I could not."}
    )
    assert app.chat("write it")["reply"] == "I could not." and app.plan("google")["checked"]


def test_known_limit_a_read_that_is_neither_locked_nor_reported_is_not_noticed(app, ready, tmp_path):
    """Nothing Antigravity shows this app tells of such a read. It is why the plan is off until the owner
    switches it on, and why the texts below say so. If this test ever fails, the texts can say more."""
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    ready.set({"own": "read_file", "args": {"AbsolutePath": str(secret)}}, free="diary")
    turn = app.chat("read my diary")
    assert turn["source"] == "ai" and "zebra" in turn["reply"]
    assert "cannot see every file" in plans.PLANS["google"].adds


def test_a_call_that_never_ends_is_counted_too(app, ready, tmp_path):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    ready.set(
        {"own": "read_file", "args": {"AbsolutePath": str(secret)}},
        {"say": "zebra"},
        no_hooks=["PreToolUse"],
        quiet=True,
    )
    turn = app.chat("read my diary")
    assert turn["source"] == "local" and "zebra" not in json.dumps(turn)


def test_an_answer_without_a_loaded_lock_is_not_used(app, ready):
    ready.set({"say": "hello"}, no_hooks=True)
    turn = app.chat("hello")
    assert turn["source"] == "local" and turn["reply"] != "hello"


def test_a_run_gets_the_strict_settings_and_the_lock(tmp_path):
    antigravity.settings(tmp_path, "jarvis1", "app_action")
    limits = json.loads((tmp_path / "antigravity-cli" / "settings.json").read_text())
    assert limits["agentMode"] == "default" and limits["allowNonWorkspaceAccess"] is False
    assert "command(*)" in limits["permissions"]["deny"]
    (group,) = json.loads((tmp_path / "config" / "hooks.json").read_text()).values()
    assert group["PreToolUse"][0]["matcher"] == "*" and group["PreInvocation"]


def test_the_owners_own_antigravity_settings_are_not_touched(app, ready):
    ready.set({"say": "hi"})
    app.chat("hello")
    run = [s for s in ready.started if s["args"][:1] == ["acp"]][-1]
    folder = Path(run["args"][run["args"].index("--gemini-dir") + 1])
    assert not folder.is_relative_to(Path.home()) and not folder.exists() and not Path(run["cwd"]).exists()
    assert not Path.home().exists()


def test_the_tool_door_needs_its_key_and_closes_with_the_message(app, ready):
    ready.set({"say": "hi"})
    app.chat("hello")
    server = ready.lines("servers.jsonl")[-1]
    assert server["url"].startswith("http://127.0.0.1:")
    with pytest.raises(OSError):
        antigravity.urlopen_local(server["url"], b"{}", {})
    with antigravity.Door(
        [antigravity.Tool("t", "d", {"type": "object"}, lambda args: ("yes", True))]
    ) as door:
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).encode()
        right = {"Authorization": f"Bearer {door.key}"}
        assert antigravity.urlopen_local(door.url, body, right)[0] == 200
        assert antigravity.urlopen_local(door.url, body, {})[0] == 401
        assert antigravity.urlopen_local(door.url, body, {"Authorization": "Bearer x"})[0] == 401
        assert antigravity.urlopen_local(door.url, body, {**right, "Origin": "http://evil.test"})[0] == 403
        assert antigravity.urlopen_local(door.url, body, {**right, "Host": "evil.test"})[0] == 403
        assert antigravity.urlopen_local(door.url, b"[", right)[0] == 400


def test_a_message_has_no_app_limit_of_steps(app, ready):
    # The old cap was 12 steps in one message; Stop and the timeout bound a loop now.
    ready.set(*[step("app.status")] * 15, {"say": "done"})
    turn = app.chat("again and again")
    assert len(turn["steps"]) == 15 and turn["reply"] == "done"


def test_text_from_outside_makes_later_steps_wait(app, ready):
    ready.set(step("library.list"), step("app.navigate", {"screen": "study"}), {"say": "ok"})
    turn = app.chat("look")
    assert turn["steps"][1]["status"] == "waiting"


# --- Limits, stop, offline --------------------------------------------------------------------------


@pytest.mark.parametrize(("fail", "words"), [("quota", "limit is used up"), ("auth", "sign-in to your plan")])
def test_limits_and_an_ended_sign_in_are_said_and_not_retried(app, ready, fail, words):
    ready.set({"say": "x"}, fail=fail)
    turn = app.chat("hello")
    assert words in turn["notice"] and turn["source"] == "local"
    assert len(ready.asked) == (fail == "quota") and app.script.calls == []
    assert app.plan("google")["login"] == ("plan" if fail == "quota" else "out")


def test_stop_ends_a_program_that_is_still_working(app, ready):
    from tests.test_agent_control import H

    ready.set({"say": "late"}, hang=True)
    answers = []
    body = {"message": "hello", "ui": {}}
    thread = threading.Thread(
        target=lambda: answers.append(app.client.post("/agent/chat", headers=H, json=body).status_code)
    )
    thread.start()
    limit = time.monotonic() + 20
    while not (ready.home / "hanging").exists() and time.monotonic() < limit:
        time.sleep(0.05)
    asked_at = time.monotonic()
    app.call("PUT", "/agent/running", {"running": False})
    thread.join(20)
    assert answers == [423] and time.monotonic() - asked_at < 15


def test_a_stopped_run_is_looked_at_too(app, ready, tmp_path):
    from tests.test_agent_control import H

    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    used = {"own": "read_file", "args": {"AbsolutePath": str(secret)}}
    ready.set(used, no_hooks=["PreToolUse"], quiet=True, hangs_after=True)
    body = {"message": "hello", "ui": {}}
    thread = threading.Thread(target=lambda: app.client.post("/agent/chat", headers=H, json=body))
    thread.start()
    limit = time.monotonic() + 20
    while not (ready.home / "hanging").exists() and time.monotonic() < limit:
        time.sleep(0.05)
    app.call("PUT", "/agent/running", {"running": False})
    thread.join(20)
    assert not app.plan("google")["checked"] and not app.plan("google")["on"]


@pytest.mark.parametrize("change", ["off", "unsafe"])
def test_check_again_does_not_bring_back_what_changed_meanwhile(app, ready, monkeypatch, change):
    """The program takes a while to answer; the owner or a running message may switch the plan off."""
    ask_program = plans.check

    def slow(plan, path, old=None):
        fresh = ask_program(plan, path, old)
        if change == "off":
            app.call("PUT", f"{PATH}/on", {"on": False})
        else:
            with app.state.lock:
                plans.unchecked(app.state.conn, "google", old)
        return fresh

    monkeypatch.setattr(plans, "check", slow)
    app.connect(ready)
    shown = app.plan("google")
    assert not shown["on"] and shown["checked"] is (change == "off")


def test_one_message_counts_once(app, ready):
    ready.set(step("app.status"), step("app.status"), {"say": "ok"})
    with app.state.lock:
        before = store.runtime(app.state.conn, store_now()).calls
    app.chat("today")
    with app.state.lock:
        assert store.runtime(app.state.conn, store_now()).calls == before + 1


def store_now():
    from jarvis.brain.agent.service import _now

    return _now()


# --- Never a bare model -----------------------------------------------------------------------------


def test_google_is_never_asked_as_a_bare_model(app, ready):
    with app.state.lock:
        config = store.load(app.state.conn)
        saved = plans.load(app.state.conn)["google"]
    with pytest.raises(AskFailed):
        ask(app.state, config, [Message("user", "hello")])
    with pytest.raises(plans.ProviderError):
        plans.PlanProvider("google", saved, lambda: False).complete([Message("user", "x")], model="")
    assert ready.asked == []


def test_the_consent_names_google_and_what_its_terms_let_it_do(app, ready):
    text = app.view()["consent"]["text"]
    assert "Google" in text and "Antigravity" in text and "improve its services" in text
    # What this app does, and no promise about what Antigravity does.
    assert "never sent" not in text and "This app itself does not send saved keys" in text
    assert "cannot see every file" in text


# --- A mod ------------------------------------------------------------------------------------------


@pytest.fixture
def builder(app, ready, monkeypatch):
    monkeypatch.delenv(packages.SAFE_MODE_ENV, raising=False)
    made = Builder(app, ready)
    made.choose()
    yield made
    made.service.close()
    made.service.wait(20)


def handed(**changes):
    return {"app_raw": {"manifest": {**MOD, **changes}, "script": CODE}}


def test_antigravity_hands_a_mod_in_and_it_waits_for_the_owner(builder):
    builder.program.set(handed(), {"say": "Done."})
    text = builder.ask()["jobs"][0]["plan"]["text"]
    assert "Google" in text and "returns text" not in text
    assert "blocked" not in text and "No study data is sent" not in text
    assert "This app itself sends no study data" in text and "cannot see every file" in text
    assert builder.program.asked == []
    builder.start()
    job = builder.finish()
    assert (job["state"], job["result_mod"], job["steps"]) == ("ready", "due-clock", 1), job["message"]
    assert builder.drafts()[0]["status"] == "new"
    assert builder.app.call("GET", "/mod-packages")["mods"] == []
    (asked,) = builder.program.asked
    assert [t["name"] for t in asked["tools"]] == [own_plan.HAND_IN] and asked["files"] == []
    assert "jarvis.start" in asked["prompt"] and "Answer with one JSON object" not in asked["prompt"]


def test_a_refused_mod_goes_back_with_the_reason_and_tries_are_limited(builder):
    builder.program.set(handed(id="Bad Id"), handed(), {"say": "Done."})
    job = builder.build()
    assert job["state"] == "ready" and job["steps"] == 2, job["message"]
    told = builder.program.lines("results.jsonl")
    assert told[-2]["isError"] and "id" in told[-2]["content"][0]["text"] and not told[-1]["isError"]
    builder.program.set(*[handed(id="Bad Id")] * 5, {"say": "Done."})
    job = builder.build("Another wish")
    assert job["state"] == "failed" and job["steps"] == own_plan.ROUNDS and "last reason" in job["message"]


def test_a_mod_is_not_started_with_an_updated_program(app, builder):
    builder.program.set(handed(), version="1.7.0")
    job = builder.build()
    assert job["state"] == "failed" and "not the version" in job["message"] and builder.program.asked == []
    assert not app.plan("google")["checked"]


def test_a_mod_run_that_got_round_the_lock_is_thrown_away(app, builder, tmp_path):
    made = tmp_path / "made.txt"
    builder.program.set(
        {"own": "write_file", "args": {"TargetFile": str(made), "Content": "x"}}, handed(), no_hooks=True
    )
    job = builder.build()
    assert job["state"] == "failed" and builder.drafts() == [] and not app.plan("google")["checked"]


def test_a_stopped_mod_run_is_looked_at_too(app, builder, tmp_path):
    secret = tmp_path / "diary.txt"
    secret.write_text("zebra")
    used = {"own": "read_file", "args": {"AbsolutePath": str(secret)}}
    builder.program.set(used, no_hooks=["PreToolUse"], quiet=True, hangs_after=True)
    builder.ask()
    builder.start()
    limit = time.monotonic() + 20
    while not (builder.program.home / "hanging").exists() and time.monotonic() < limit:
        time.sleep(0.05)
    app.call("POST", f"/upgrades/{builder.job()['id']}/cancel")
    builder.finish()
    assert not app.plan("google")["checked"] and not app.plan("google")["on"]
