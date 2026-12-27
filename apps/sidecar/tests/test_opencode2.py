"""OpenCode's own free models and OpenCode 2, through a fake. See specs/opencode-upgrades.feature."""

import json

import pytest

from jarvis.brain.upgrades import opencode, opencode2
from jarvis.brain.upgrades.opencode import RunError
from jarvis.llm import policy
from tests.test_app_upgrades import (
    KEY,
    OTHER_KEY,
    TOKEN,
    app,  # noqa: F401 - the fixture
    beating,
    configure_local_mods,
    configure_router_mods,
    mod_files,
    still,
)

DEEPSEEK = "opencode/deepseek-v4.1-flash-free"
V2 = "opencode v2.6.7"


def free(app, model=DEEPSEEK, **more):  # noqa: F811
    app.call("PUT", "/upgrades/config", {"native_model": model, **more})


def will(app, *runs, **more):  # noqa: F811
    app.will(*(runs or ({"write": mod_files()},)), **{"version": V2, **more})


def asked(app):  # noqa: F811
    path = app.bin / "asked.jsonl"
    return [json.loads(line) for line in path.read_text("utf-8").splitlines()] if path.exists() else []


def tool(name, status="completed", error=""):
    return {"type": "tool_use", "part": {"tool": name, "state": {"status": status, "error": error}}}


# --- Choosing a free model -----------------------------------------------------------------------------


def test_nothing_is_chosen_until_the_owner_chooses(app):  # noqa: F811
    view = app.view()
    assert view["config"]["native_model"] is None
    assert [m["id"] for m in view["native_models"]] == [DEEPSEEK, "opencode/hy4-flash-free"]
    app.call("PUT", "/upgrades/config", {"native_model": "opencode/claude-opus-5-6"}, 422)


def test_the_plan_says_where_it_goes_and_on_which_terms(app):  # noqa: F811
    free(app)
    will(app)
    job = app.ask()["jobs"][0]
    assert job["startable"]
    for part in (
        "Show due cards in a band",
        "DeepSeek V4.1 Flash",
        "opencode.ai",
        "AI company that runs the model",
        "improve its service",
        "opencode.ai/legal/terms-of-service",
        "no paid model",
        "OpenCode 2",
        "not an operating-system sandbox",
        "separately Allow",
    ):
        assert part in job["plan"]["text"]
    assert app.view()["destination"] == "OpenCode's own free model DeepSeek V4.1 Flash (opencode.ai)"
    assert app.seen() == [] and asked(app) == []


def test_one_tap_builds_a_mod_that_waits_in_mods(app):  # noqa: F811
    app.router()
    free(app, engine="router")
    will(app, {"write": mod_files(), "events": [{"type": "step_start"}, {"type": "step_start"}]})
    job = app.build()
    assert (job["state"], job["result_mod"], job["steps"]) == ("ready", "due-clock", 2)
    assert app.drop() == ["due-clock"] and app.call("GET", "/mod-packages")["mods"] == []
    run = app.seen()[0]
    assert run["args"] == [
        *("run", "--standalone", "--format", "json"),
        *("--model", DEEPSEEK, "--title", "jarvis-upgrade", "--archived"),
    ]
    assert "Show due cards" in run["prompt"]
    # The owner's router is set up, but neither its key nor its address is in this run.
    everything = json.dumps([run, asked(app)])
    for private in (KEY, OTHER_KEY, TOKEN, str(app.data), "router.example.test"):
        assert private not in everything
    assert opencode.KEY_ENV not in run["env"] and "OPENCODE_API_KEY" not in run["env"]
    assert run["env"]["OPENCODE_DISABLE_PROJECT_CONFIG"] == "1"
    config = json.loads(run["env"]["OPENCODE_CONFIG_CONTENT"])
    assert "providers" not in config and config["model"] == DEEPSEEK
    assert [p for p in config["policies"] if p["action"] == "provider.use"] == [
        {"action": "provider.use", "resource": "*", "effect": "deny"},
        {"action": "provider.use", "resource": "opencode", "effect": "allow"},
    ]


def test_an_existing_mod_can_be_changed_but_the_source_cannot(app):  # noqa: F811
    free(app)
    will(app)
    assert app.build()["state"] == "ready"
    will(app, {"write": mod_files("jarvis.start(() => 1)\n", version="1.1.0")})
    assert app.build("Make it blue", mod_id="due-clock")["state"] == "ready"
    assert "due-clock" in app.seen()[-1]["prompt"]
    app.ask("Change app source", kind="source")
    app.start(409)
    assert len(app.seen()) == 2


def test_the_tap_works_once_and_only_for_the_model_it_showed(app):  # noqa: F811
    free(app)
    will(app)
    shown = app.ask()["jobs"][0]["plan"]["digest"]
    free(app, "opencode/hy4-flash-free")
    app.tap("start", shown, 409)
    fresh = app.job()["plan"]["digest"]
    app.tap("start", fresh)
    assert app.finish()["state"] == "ready"
    app.tap("start", fresh, 409)
    assert len(app.seen()) == 1


@pytest.mark.parametrize("off", [{"offline": True}, {"mode": "off"}])
def test_offline_and_ai_off_stop_free_models_too(app, off):  # noqa: F811
    free(app)
    will(app)
    app.ask()
    policy.save(app.state.conn, policy.PolicyData(**off))
    app.start(409)
    assert app.seen() == [] and asked(app) == []


def test_going_offline_during_a_run_ends_the_whole_tree(app):  # noqa: F811
    free(app)
    will(app, {"hang": True})
    app.ask()
    app.start()
    assert beating(app)
    policy.save(app.state.conn, policy.PolicyData(offline=True))
    assert app.finish()["state"] == "cancelled"
    assert still(app) and app.drop() == []


def test_the_bot_can_ask_but_only_the_tap_starts_it(app):  # noqa: F811
    free(app)
    will(app)
    request = {"action": "app.request_change", "args": {"requirement": "Show due cards in a band"}}
    assert app.call("POST", "/agent/run", request)["steps"][0]["status"] == "waiting"
    card = app.call("GET", "/agent/state")["pending"][0]
    body = {"digest": card["digest"], "confirmed": True}
    app.call("POST", f"/agent/pending/{card['id']}/confirm", body)
    assert app.job()["state"] == "draft" and app.seen() == [] and asked(app) == []
    app.start()
    assert app.finish()["state"] == "ready"


# --- Which OpenCode is installed -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("version", "words"),
    [
        ("1.14.46", "need OpenCode 2; this PC has 1.14.46"),
        ("opencode v2.2.5", "this PC has 2.2.5"),
        ("opencode v3.0.0", "does not know"),
        ("something else", "does not know"),
    ],
)
def test_another_version_is_named_and_nothing_is_sent(app, version, words):  # noqa: F811
    free(app)
    will(app, version=version)
    job = app.build()
    assert job["state"] == "failed" and words in job["message"]
    assert app.seen() == [] and app.drop() == []


@pytest.mark.parametrize("setup", [configure_router_mods, configure_local_mods])
def test_the_owners_own_model_also_works_with_opencode_2(app, setup):  # noqa: F811
    setup(app)
    will(app)
    assert app.build()["state"] == "ready"
    run = app.seen()[0]
    assert run["args"][run["args"].index("--model") + 1] == "jarvis/chosen"
    config = json.loads(run["env"]["OPENCODE_CONFIG_CONTENT"])
    jarvis = config["providers"]["jarvis"]
    assert config["policies"][1] == {"action": "provider.use", "resource": "jarvis", "effect": "allow"}
    assert KEY not in run["env"]["OPENCODE_CONFIG_CONTENT"]
    assert all(KEY not in json.dumps(question) for question in asked(app))
    if setup is configure_router_mods:
        assert jarvis["settings"]["baseURL"] == "https://router.example.test/v1"
        assert run["env"][opencode.KEY_ENV] == KEY
    else:
        assert jarvis["settings"]["baseURL"] == "http://127.0.0.1:11434/v1"


# --- What the installed program says before a run -------------------------------------------------------


def rule(action, resource="*", effect="allow"):
    return {"action": action, "resource": resource, "effect": effect}


@pytest.mark.parametrize(
    ("answer", "words"),
    [
        ({"extra_rules": [rule("shell")]}, "still allow shell"),
        ({"extra_rules": [rule("edit", "*")]}, "still allow edit"),
        ({"extra_rules": [rule("webfetch", effect="ask")]}, "still allow webfetch"),
        ({"extra_rules": [rule("external_directory", "C:/secret/*")]}, "still allow external_directory"),
        ({"rules": []}, "every tool"),
        ({"rules": [rule("*", effect="deny")]}, "file rules"),
        ({"rules": "all"}, "did not say"),
        (
            {"sources": [{"type": "document", "path": "/etc/opencode/opencode.json", "info": {}}]},
            "another place",
        ),
        ({"sources": [{"type": "directory", "path": "/etc/opencode"}]}, "another place"),
        ({"models": ["opencode/other-free"]}, "not on this OpenCode's list"),
        ({"models": [DEEPSEEK, "openai/gpt"]}, "models that were not chosen"),
    ],
)
def test_a_wider_or_unclear_answer_is_not_started(app, answer, words):  # noqa: F811
    free(app)
    will(app, **answer)
    job = app.build()
    assert job["state"] == "failed" and words in job["message"]
    assert app.seen() == [] and app.drop() == []


def test_later_denials_are_fine(app):  # noqa: F811
    free(app)
    will(app, extra_rules=[rule("browser", effect="deny"), rule("skill", "browser", "deny")])
    assert app.build()["state"] == "ready"


# --- What happens during a run ---------------------------------------------------------------------------


def error(kind):
    return {"type": "error", "error": {"type": kind, "message": f"secret detail {KEY}"}}


@pytest.mark.parametrize(
    ("event", "words"),
    [
        (error("provider.free-limit"), "free limit is used up"),
        (error("provider.no-route"), "Choose another model"),
        (error("provider.transport"), "could not reach"),
        (error("provider.auth"), "did not accept the free use"),
        (error("provider.something-new"), "(provider.something-new)"),
        ({"type": "retry", "attempt": 9, "error": {"type": "provider.transport"}}, "could not reach"),
        ({"type": "step_finish", "part": {"cost": 0.01}}, "reported a cost"),
        (tool("shell"), "does not allow"),
    ],
)
def test_trouble_ends_the_run_with_a_reason_and_no_mod(app, event, words):  # noqa: F811
    free(app)
    will(app, {"write": mod_files(), "events": [event]})
    job = app.build()
    assert job["state"] == "failed" and words in job["message"] and "secret detail" not in job["message"]
    assert app.drop() == [] and len(app.seen()) == 1  # and nothing else took over


def test_a_refused_try_is_counted_and_the_work_goes_on(app):  # noqa: F811
    free(app)
    tries = [
        tool("shell", "error", 'No tool named "shell" is currently available. Please use another.'),
        tool("read", "error", "Permission denied: external_directory"),
        {"type": "retry", "attempt": 2, "error": {"type": "provider.transport"}},
        {"type": "step_finish", "part": {"cost": 0}},
        tool("patch"),
    ]
    will(app, {"write": mod_files(), "events": tries})
    job = app.build()
    assert (job["state"], job["refused"]) == ("ready", 2)


def test_the_step_limit_holds(app):  # noqa: F811
    free(app)
    will(app, {"write": mod_files(), "events": [{"type": "step_start"}] * (opencode.MAX_STEPS + 1)})
    job = app.build()
    assert job["state"] == "failed" and "step limit" in job["message"]


# --- The permit --------------------------------------------------------------------------------------------


def test_the_permit_takes_each_command_once_and_in_order(tmp_path, monkeypatch):
    monkeypatch.setattr(opencode.tempfile, "gettempdir", lambda: str(tmp_path.resolve()))
    room = tmp_path.resolve() / "jarvis-upgrade-x" / "room"
    room.mkdir(parents=True)
    exe = tmp_path / "opencode"
    exe.write_text("x", encoding="utf-8")

    def permit(model=DEEPSEEK, key=None):
        nothing = {"dispatch_guard": None, "check_environment": lambda env, run: None}
        return opencode.LocalModLaunch(exe, room, None, model, lambda: None, selected_key=key, **nothing)

    for bad in ({"model": "opencode/claude-opus-5-6"}, {"key": KEY}):
        with pytest.raises(RunError):
            permit(**bad)
    launch = permit()

    def allowed(args, env):
        try:
            launch.allow([str(exe), *args], room, env)
        except RunError:
            return False
        return True

    run = opencode2.run_args(DEEPSEEK)
    assert not allowed(run, launch.env) and not allowed(opencode2.CONFIG_ARGS, launch.debug_env)
    assert allowed(("--version",), launch.debug_env) and not allowed(("--version",), launch.debug_env)
    launch.speak((2, 6, 7))
    for args in opencode2.CHECKS:
        assert not allowed(run, launch.env)
        assert allowed(args, launch.debug_env) and not allowed(args, launch.debug_env)
    assert not allowed(run, launch.env)  # asked, but not yet judged
    launch.checked = True
    assert not allowed(run, {**launch.env, "OPENCODE_API_KEY": "x"})
    assert allowed(run, launch.env) and not allowed(run, launch.env)


def test_versions_are_read_strictly():
    assert opencode2.version_of("opencode v2.6.7\n") == (2, 6, 7)
    assert opencode2.version_of("1.14.46") == (1, 14, 46)
    for text in ("", "opencode v2", "2.6.7-dev", "warning\n2.6.7", "opencode v2.6.7 (custom)"):
        assert opencode2.version_of(text) is None


# --- OpenCode 1, as the real 1.19.6 answers ------------------------------------------------------------


def first_report(home, *more):
    def line(name, action, pattern="*"):
        return {"permission": name, "action": action, "pattern": pattern}

    defaults = [line("*", "allow"), line("external_directory", "ask"), line("read", "ask", "*.env")]
    ours = [line("*", "deny"), line("read", "allow"), line("edit", "allow"), line("bash", "deny")]
    own = line("external_directory", "allow", f"{home}/data/opencode/tool-output/*")
    rules = [*defaults, *ours, line("external_directory", "deny"), own, *(line(*m) for m in more)]
    return {"tools": {"read": True, "edit": True, "bash": False}, "permission": rules}


def test_the_defaults_of_opencode_1_before_our_rules_do_not_count(tmp_path):
    opencode.strict_mod_policy(first_report(tmp_path), tmp_path)


@pytest.mark.parametrize(
    "more",
    [
        ("*", "allow"),
        ("bash", "ask"),
        ("external_directory", "allow", "C:/secret/*"),
        ("external_directory", "allow", "tool-output/*"),
        ("read", "ask", "*.env"),
    ],
)
def test_anything_wider_after_our_rules_is_refused(tmp_path, more):
    with pytest.raises(RunError):
        opencode.strict_mod_policy(first_report(tmp_path, more), tmp_path)


def test_opencode_1_without_our_rules_is_refused(tmp_path):
    report = first_report(tmp_path)
    report["permission"] = [r for r in report["permission"] if r["permission"] != "*"]
    with pytest.raises(RunError):
        opencode.strict_mod_policy(report, tmp_path)
