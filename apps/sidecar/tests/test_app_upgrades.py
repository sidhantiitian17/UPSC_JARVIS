"""App upgrades through a fake OpenCode. See specs/opencode-upgrades.feature. Nothing reaches a model."""

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.brain.upgrades import opencode, service, source
from jarvis.brain.upgrades.source import Check
from jarvis.llm import policy
from jarvis.mods import packages

TOKEN = "u" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
KEY = "synthetic-router-key-111"
OTHER_KEY = "synthetic-youtube-key-222"
MOD = {
    "format": 1,
    "id": "due-clock",
    "name": "Due clock",
    "version": "1.0.0",
    "description": "Shows how many cards are due.",
    "entry": "mod.js",
    "slots": [{"slot": "band", "title": "Due"}],
    "capabilities": ["study.today"],
}
CODE = "jarvis.start(() => {})\n"


def mod_files(code=CODE, **changes):
    return {"mod/mod.json": json.dumps({**MOD, **changes}), "mod/mod.js": code}


class App:
    def __init__(self, tmp_path):
        self.data, self.bin = tmp_path / "data", tmp_path / "bin"
        self.bin.mkdir()
        shutil.copyfile(Path(__file__).parent / "fake_opencode.py", self.bin / "fake_opencode.py")
        if sys.platform == "win32":
            (self.bin / "opencode.cmd").write_text(
                f'@"{sys.executable}" "%~dp0fake_opencode.py" %*\r\n', encoding="utf-8"
            )
        else:
            exe = self.bin / "opencode"
            exe.write_text(f"#!/bin/sh\nexec '{sys.executable}' '{self.bin}/fake_opencode.py' \"$@\"\n")
            exe.chmod(0o755)
        self.open()

    def open(self):
        self.client = TestClient(create_app(TOKEN, data_dir=self.data))
        self.state = self.client.app.state.jarvis
        self.service = self.state.upgrades

    def will(self, *runs, **more):
        (self.bin / "plan.json").write_text(json.dumps({"runs": runs, **more}), encoding="utf-8")

    def seen(self):
        path = self.bin / "seen.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []

    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, path, headers=H, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def view(self):
        return self.call("GET", "/upgrades")

    def job(self, n=0):
        return self.view()["jobs"][n]

    def router(self):
        setup = self.call(
            "PUT", "/coach/setup", {"base_url": "https://router.example.test/v1", "model": "m1"}
        )
        self.call("PUT", f"/secrets/{setup['secret_name']}", {"value": KEY})
        self.state.secrets.set("youtube", OTHER_KEY)
        self.call("PUT", "/upgrades/config", {"engine": "router"})

    def ask(self, requirement="Show due cards in a band", status=200, **more):
        return self.call("POST", "/upgrades", {"requirement": requirement, **more}, status)

    def tap(self, step, digest, status=200, n=0):
        body = {"digest": digest, "confirmed": True}
        return self.call("POST", f"/upgrades/{self.job(n)['id']}/{step}", body, status)

    def start(self, status=200):
        return self.tap("start", self.job()["plan"]["digest"], status)

    def finish(self):
        self.service.wait(60)
        job = self.job()
        assert job["state"] not in service.BUSY
        return job

    def build(self, requirement="Show due cards in a band", **more):
        self.ask(requirement, **more)
        self.start()
        return self.finish()

    def drop(self):
        folder = self.data / "mods" / "drop"
        return sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.delenv(packages.SAFE_MODE_ENV, raising=False)
    monkeypatch.setenv("PATH", str(tmp_path / "bin") + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("JARVIS_TOKEN", TOKEN)
    monkeypatch.setenv("SOME_API_KEY", OTHER_KEY)
    app = App(tmp_path)
    yield app
    app.service.close()
    app.service.wait(20)


@pytest.fixture
def ready(app, monkeypatch):
    # Exercise legacy lifecycle with the repo's trusted synthetic runner only.
    # No product setting or environment variable can enable this bypass.
    monkeypatch.setattr(opencode, "isolation_problem", lambda: None)
    app.router()
    app.will({"write": mod_files()})
    return app


# --- Being ready -----------------------------------------------------------------------------------


def test_missing_program_keeps_a_draft_and_claims_nothing(ready, monkeypatch):
    monkeypatch.setattr(opencode, "find", lambda: None)
    view = ready.ask()
    assert view["installed"] is False and "Nothing was downloaded" in view["install_hint"]
    job = view["jobs"][0]
    assert job["state"] == "draft" and "not on this PC" in job["plan"]["problem"]
    assert "not on this PC" in ready.start(409)["detail"]


def test_a_start_needs_a_chosen_model_its_key_and_ai_switched_on(app):
    app.will({"write": mod_files()})
    app.ask()
    assert "Choose which AI" in app.start(409)["detail"]
    app.call("PUT", "/upgrades/config", {"engine": "router"})
    assert "router" in app.start(409)["detail"]
    app.router()
    policy.save(app.state.conn, policy.PolicyData(offline=True))
    assert "offline" in app.start(409)["detail"]
    assert app.seen() == []


# --- Starting ----------------------------------------------------------------------------------------


def test_start_is_bound_to_the_shown_plan(ready):
    plan = ready.ask()["jobs"][0]["plan"]
    for part in ("Show due cards in a band", "OpenCode", "router.example.test", "m1", "daily limits"):
        assert part in plan["text"]
    path = f"/upgrades/{ready.job()['id']}/start"
    for body in ({"digest": plan["digest"]}, {"digest": plan["digest"], "confirmed": "true"}):
        ready.call("POST", path, body, 422)
    ready.call("PUT", "/coach/setup", {"base_url": "https://other.example.test/v1", "model": "m1"})
    ready.call("POST", path, {"digest": plan["digest"], "confirmed": True}, 409)
    assert ready.seen() == []


def test_agent_request_waits_for_the_tap_and_the_tap_starts_exactly_it(ready):
    run = {"action": "app.request_change", "args": {"requirement": "Show due cards in a band"}}
    assert ready.call("POST", "/agent/run", run)["steps"][0]["status"] == "waiting"
    assert ready.view()["jobs"] == [] and ready.seen() == []
    card = ready.call("GET", "/agent/state")["pending"][0]
    assert "router.example.test" in card["effect"]
    reply = ready.call(
        "POST", f"/agent/pending/{card['id']}/confirm", {"digest": card["digest"], "confirmed": True}
    )
    assert "has not changed yet" in reply["reply"]
    assert ready.finish()["state"] == "ready"
    status = ready.call("POST", "/agent/run", {"action": "app.change_status", "args": {}})
    assert "ready" in status["steps"][0]["lines"][0]


def test_the_model_cannot_approve_and_has_no_other_way_in(ready):
    for extra in ({"confirmed": True}, {"digest": "a" * 64}):
        run = {"action": "app.request_change", "args": {"requirement": "Add a clock", **extra}}
        assert ready.call("POST", "/agent/run", run)["steps"][0]["status"] == "refused"
    names = [a["name"] for a in ready.call("GET", "/agent/actions") if "change" in a["name"]]
    assert names == ["app.change_status", "app.request_change"]


def test_a_request_with_a_saved_key_is_refused(ready):
    ready.ask(f"Use {OTHER_KEY} for search", 422)


# --- Containment -------------------------------------------------------------------------------------


def test_the_child_gets_a_small_world(ready):
    assert ready.build("Show due cards; $(whoami) & del")["state"] == "ready"
    run = ready.seen()[0]
    assert KEY not in json.dumps(run["args"]) and "whoami" not in json.dumps(run["args"])
    assert "$(whoami) & del" in run["prompt"]
    env = run["env"]
    assert [k for k, v in env.items() if KEY in v] == [opencode.KEY_ENV]
    everything = json.dumps(env)
    for private in (TOKEN, OTHER_KEY, str(ready.data)):
        assert private not in everything
    cwd = Path(run["cwd"]).resolve()
    assert not cwd.is_relative_to(ready.data.resolve())
    assert not cwd.is_relative_to(source.LIVE_ROOT)
    for home in ("HOME", "USERPROFILE", "APPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME"):
        assert Path(env[home]).resolve().is_relative_to(cwd.parent)
    config = json.loads(env["OPENCODE_CONFIG_CONTENT"])
    rules = config["permission"]
    assert next(iter(rules.items())) == ("*", "deny")  # the last matching rule wins, so this comes first
    for tool in ("bash", "webfetch", "websearch", "task", "skill", "external_directory"):
        assert rules[tool] == "deny"
    assert config["share"] == "disabled" and config["enabled_providers"] == ["jarvis"]
    assert env["OPENCODE_DISABLE_PROJECT_CONFIG"] == "1"
    assert {"GUIDE.md", "example/mod.json"} <= set(run["files"])
    assert not cwd.parent.exists()


@pytest.mark.parametrize(
    "wide", [{"tools": {"bash": True}}, {"tools": {"new_net": True}}, {"outside": "ask"}]
)
def test_a_version_that_would_allow_more_is_not_started(ready, wide):
    ready.will({"write": mod_files()}, **wide)
    job = ready.build()
    assert job["state"] == "failed" and "would still allow" in job["message"]
    assert ready.seen() == [] and ready.drop() == []


def beating(app):
    beat = app.bin / "beat.txt"
    for _ in range(200):
        if beat.exists() and beat.stat().st_size:
            return True
        time.sleep(0.05)
    return False


def still(app):
    beat = app.bin / "beat.txt"
    before = beat.stat().st_size
    time.sleep(0.5)
    return beat.stat().st_size == before


@pytest.mark.parametrize("how", ["cancel", "stop agent", "ai off", "close"])
def test_every_way_to_stop_ends_the_whole_tree(ready, how):
    ready.will({"hang": True})
    ready.ask()
    ready.start()
    assert beating(ready)
    ready.start(409)
    workspace = Path(ready.seen()[0]["cwd"]).parent
    if how == "cancel":
        ready.call("POST", f"/upgrades/{ready.job()['id']}/cancel")
    elif how == "stop agent":
        ready.call("PUT", "/agent/running", {"running": False})
    elif how == "ai off":
        policy.save(ready.state.conn, policy.PolicyData(mode="off"))
    else:
        ready.service.close()
    assert ready.finish()["state"] == "cancelled"
    assert still(ready)
    assert not workspace.exists() and ready.drop() == []


def test_time_limit_and_program_errors_are_failures(ready, monkeypatch):
    ready.will({"error": f"401 bad key {KEY}"})
    job = ready.build()
    assert job["state"] == "failed" and "401" in job["message"] and KEY not in job["message"]
    ready.will({"code": 3})
    ready.start()
    assert "code 3" in ready.finish()["message"]
    monkeypatch.setattr(service, "MOD_SECONDS", 1)
    ready.will({"hang": True})
    ready.start()
    job = ready.finish()
    assert job["state"] == "failed" and "longer than" in job["message"]
    assert still(ready)


def test_a_run_cut_off_by_closing_the_app_can_be_started_again(ready):
    ready.ask()
    path = ready.data / "upgrades" / "state.json"
    saved = json.loads(path.read_text(encoding="utf-8"))
    saved["jobs"][0].update(state="running", workspace=str(ready.data))
    path.write_text(json.dumps(saved), encoding="utf-8")
    again = service.UpgradeService(ready.state)
    job = again.view().jobs[0]
    assert job.state == "failed" and "closed" in job.message and job.startable
    assert ready.data.is_dir()  # a path this service did not make is never deleted


# --- A mod -------------------------------------------------------------------------------------------


def test_a_request_becomes_a_reviewable_mod(ready):
    ready.will({"write": {**mod_files(), "mod/run.exe": "x", "GUIDE.md": "changed"}, "blocked": True})
    job = ready.build()
    assert (job["state"], job["result_mod"], job["refused"]) == ("ready", "due-clock", 1)
    folder = ready.data / "mods" / "drop" / "due-clock"
    assert sorted(p.name for p in folder.iterdir()) == ["mod.js", "mod.json"]
    mods = ready.call("GET", "/mod-packages")
    assert mods["mods"] == []
    assert next(d for d in mods["drafts"] if d["id"] == "due-clock")["status"] == "new"
    ready.start()
    assert ready.finish()["result_mod"] == "due-clock-2"
    assert (folder / "mod.js").read_text(encoding="utf-8") == CODE


def test_changing_a_mod_gives_a_newer_version_with_a_way_back(ready):
    ready.build()
    install = {"source": "drop", "id": "due-clock"}
    old = ready.call("POST", "/mod-packages/install", install)["mods"][0]
    ready.ask("Change it", 404, mod_id="other-mod")
    ready.will({"write": mod_files("jarvis.start(() => 2)\n")})
    job = ready.build("Make it green", mod_id="due-clock")
    assert {"mod/mod.json", "mod/mod.js"} <= set(ready.seen()[-1]["files"])
    assert (job["state"], job["result_mod"]) == ("ready", "due-clock")
    draft = next(d for d in ready.call("GET", "/mod-packages")["drafts"] if d["id"] == "due-clock")
    assert draft["status"] == "update" and draft["manifest"]["version"] == "1.0.1"
    assert ready.call("GET", "/mod-packages")["mods"][0]["digest"] == old["digest"]
    ready.call("POST", "/mod-packages/install", install)
    back = ready.call("POST", "/mod-packages/due-clock/rollback")["mods"][0]
    assert back["digest"] == old["digest"]


def test_a_faulty_mod_gets_one_more_try(ready):
    bad = {"write": mod_files(capabilities=["network"])}
    ready.will(bad, {"write": mod_files()})
    assert ready.build()["state"] == "ready"
    assert "capabilities" in ready.seen()[1]["prompt"]
    shutil.rmtree(ready.data / "mods" / "drop")
    (ready.bin / "seen.json").unlink()
    ready.will(bad)
    ready.start()
    job = ready.finish()
    assert job["state"] == "failed" and "capabilities" in job["message"]
    assert len(ready.seen()) == 2 and ready.drop() == []


def test_a_result_that_holds_a_key_is_thrown_away(ready):
    ready.will({"write": mod_files(f"const k = '{KEY}'\n")})
    job = ready.build()
    assert job["state"] == "failed" and KEY not in json.dumps(job) and ready.drop() == []


def test_the_packaged_guide_is_the_documented_one():
    docs = source.LIVE_ROOT / "docs" / "mods.md"
    assert service.GUIDE.read_text(encoding="utf-8") == docs.read_text(encoding="utf-8")


# --- The app's source ----------------------------------------------------------------------------------

PAGE = "apps/sidecar/src/page.py"


def git(cwd, *args):
    who = ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false"]
    subprocess.run(["git", *who, *args], cwd=cwd, check=True, capture_output=True)


@pytest.fixture
def dev(ready, tmp_path, monkeypatch):
    root = tmp_path / "live app"
    for name, text in {
        PAGE: "one\ntwo\nthree\n",
        "apps/sidecar/pyproject.toml": "[project]\n",
        "package.json": "{}\n",
        "CLAUDE.md": "rules\n",
        ".gitattributes": "* text=auto eol=lf\n",
        ".gitignore": ".env\n",
    }.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text, encoding="utf-8", newline="")
    git(root, "init", "-q")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "base")
    (root / ".env").write_text("SECRET=1", encoding="utf-8")
    (root / "notes.txt").write_text("not committed", encoding="utf-8")
    ready.root = ready.service.live_root = root
    ready.call("PUT", "/upgrades/config", {"engine": "router", "developer_mode": True})
    ready.will({"write": {PAGE: "one\nTWO\nthree\n", "docs/new.md": "hello\n"}})
    passing = [Check("Tests", [sys.executable, "-c", "import os; print(sorted(os.environ))"], ".")]
    monkeypatch.setattr(source, "checks", lambda files: passing)
    return ready


def live(app):
    return (app.root / PAGE).read_text(encoding="utf-8")


def test_source_changes_need_a_checkout_and_developer_mode(ready, tmp_path):
    ready.ask("Change the source", kind="source")
    assert "developer mode" in ready.start(409)["detail"].lower()
    ready.service.live_root = tmp_path
    assert "git source folder" in ready.view()["source_problem"]
    body = {"engine": "router", "developer_mode": True}
    assert "git source folder" in ready.call("PUT", "/upgrades/config", body, 409)["detail"]


def test_opencode_works_on_a_copy_without_git_data(dev):
    job = dev.build("Shout two", kind="source")
    assert job["state"] == "review" and job["files"] == [PAGE, "docs/new.md"]
    run = dev.seen()[0]
    assert "CLAUDE.md" in run["files"]
    assert not [f for f in run["files"] if f.startswith(".git/") or f in (".git", ".env", "notes.txt")]
    assert str(dev.root) not in json.dumps(run)
    assert "two" in live(dev) and not (dev.root / "docs").exists()
    diff = dev.call("GET", f"/upgrades/{job['id']}/diff")["diff"]
    assert "-two" in diff and "+TWO" in diff and "+hello" in diff


@pytest.mark.parametrize(
    "path",
    [
        "package.json",
        "scripts/x.py",
        ".github/workflows/x.yml",
        ".githooks/pre-commit",
        ".gitattributes",
        "apps/sidecar/pyproject.toml",
        "apps/sidecar/src/jarvis/db/migrations/0099_x.sql",
    ],
)
def test_files_outside_the_scope_fail_by_name(dev, path):
    dev.will({"write": {PAGE: "x\n", path: "x\n"}})
    job = dev.build("Shout two", kind="source")
    assert job["state"] == "failed" and path in job["message"] and job["diff_digest"] is None


def test_check_apply_and_roll_back_in_order(dev):
    job = dev.build("Shout two", kind="source")
    digest = job["diff_digest"]
    assert "Run the checks first" in dev.tap("apply", digest, 409)["detail"]
    dev.tap("checks", "0" * 64, 409)
    dev.tap("checks", digest)
    job = dev.finish()
    assert job["state"] == "checked" and job["checks"][0]["passed"]
    assert "two" in live(dev)
    dev.tap("apply", "0" * 64, 409)
    dev.call("POST", f"/upgrades/{job['id']}/apply", {"digest": digest}, 422)
    job = dev.tap("apply", digest)["jobs"][0]
    assert job["state"] == "applied" and "TWO" in live(dev) and (dev.root / "docs/new.md").exists()
    dev.call("DELETE", f"/upgrades/{job['id']}", status=409)
    dev.open()  # the way back survives a restart
    dev.service.live_root = dev.root
    job = dev.tap("rollback", digest)["jobs"][0]
    assert job["state"] == "rolled_back"
    assert live(dev) == "one\ntwo\nthree\n" and not (dev.root / "docs/new.md").exists()


def test_failed_checks_block_apply_and_hold_no_key(dev, monkeypatch):
    code = "import os, sys; print(sorted(os.environ.values())); sys.exit(1)"
    failing = [Check("Tests", [sys.executable, "-c", code], ".")]
    monkeypatch.setattr(source, "checks", lambda files: failing)
    digest = dev.build("Shout two", kind="source")["diff_digest"]
    dev.tap("checks", digest)
    job = dev.finish()
    assert job["state"] == "checks_failed" and not job["checks"][0]["passed"]
    for private in (KEY, OTHER_KEY, TOKEN):
        assert private not in json.dumps(job)
    dev.tap("apply", digest, 409)
    assert "two" in live(dev)


def test_apply_and_roll_back_are_all_or_nothing(dev):
    digest = dev.build("Shout two", kind="source")["diff_digest"]
    dev.tap("checks", digest)
    dev.finish()
    (dev.root / PAGE).write_text("one\nmine\nthree\n", encoding="utf-8", newline="")
    assert "nothing was applied" in dev.tap("apply", digest, 409)["detail"]
    assert live(dev) == "one\nmine\nthree\n" and not (dev.root / "docs").exists()
    (dev.root / PAGE).write_text("one\ntwo\nthree\n", encoding="utf-8", newline="")
    dev.tap("apply", digest)
    (dev.root / PAGE).write_text("one\nTWO, edited\nthree\n", encoding="utf-8", newline="")
    assert "nothing was rolled back" in dev.tap("rollback", digest, 409)["detail"]
    assert (dev.root / "docs/new.md").exists()


def test_forgetting_deletes_text_diff_and_copy(dev):
    job = dev.build("Shout two", kind="source")
    workspace = Path(dev.seen()[0]["cwd"]).parent
    assert workspace.is_dir()
    assert dev.call("DELETE", f"/upgrades/{job['id']}")["jobs"] == []
    assert not workspace.exists()
    folder = dev.data / "upgrades"
    assert [p.name for p in folder.iterdir()] == ["state.json"]
    assert "Shout" not in (folder / "state.json").read_text(encoding="utf-8")


def test_checks_follow_the_changed_parts(monkeypatch):
    monkeypatch.setattr(source.shutil, "which", lambda name: f"/tools/{name}")
    names = lambda *files: [c.name for c in source.checks(list(files))]  # noqa: E731
    assert names("docs/a.md") == []
    assert names("apps/sidecar/src/a.py") == ["Python lint", "Python tests"]
    assert names("packages/shared/src/a.ts")[-1] == "Desktop tests"


def test_unverified_os_isolation_keeps_owner_drafts_inert(app, monkeypatch):
    app.router()
    app.will({"write": mod_files()})

    def forbidden(*_args, **_kwargs):
        raise AssertionError("no child process may launch without verified isolation")

    monkeypatch.setattr(opencode, "_spawn", forbidden)
    job = app.ask()["jobs"][0]
    assert job["state"] == "draft" and not job["startable"]
    assert "isolation" in job["plan"]["problem"].lower()
    monkeypatch.setattr(service.tempfile, "mkdtemp", forbidden)
    monkeypatch.setattr(app.state.secrets, "get", forbidden)
    app.start(409)
    assert app.job()["state"] == "draft" and app.seen() == [] and not app.drop()


def test_low_level_spawn_cannot_bypass_unverified_isolation(app, monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("no host process launch")

    monkeypatch.setattr(subprocess, "Popen", forbidden)
    with pytest.raises(opencode.RunError, match="isolation"):
        opencode._spawn(["unused"], app.bin, {})


def test_legacy_review_and_checked_state_do_not_bypass_unverified_isolation(app, monkeypatch):
    import hashlib

    app.router()
    monkeypatch.setattr(source, "why_not", lambda _root: None)
    app.call("PUT", "/upgrades/config", {"engine": "router", "developer_mode": True})
    app.ask("Change a source file", kind="source")
    job = app.service._job(app.job()["id"])
    patch = b"synthetic patch for test only"
    digest = hashlib.sha256(patch).hexdigest()
    app.service._patch_file(job).write_bytes(patch)
    job.diff_digest = digest
    workspace = app.bin / "synthetic-review"
    (workspace / "source").mkdir(parents=True)
    job.workspace = str(workspace)
    job.state = "review"
    effects = []
    monkeypatch.setattr(source, "checks", lambda *_: effects.append("checks") or [])
    monkeypatch.setattr(source, "change_live", lambda *_a, **_kw: effects.append("apply"))
    assert "isolation" in app.tap("checks", digest, 409)["detail"].lower()
    job.state = "checked"
    assert "isolation" in app.tap("apply", digest, 409)["detail"].lower()
    assert effects == [] and job.state == "checked"


def test_direct_apply_helper_cannot_launch_git_without_verified_isolation(app, monkeypatch):
    def forbidden(*_args, **_kwargs):
        raise AssertionError("no host git apply for unverified generated source")

    monkeypatch.setattr(source, "_git", forbidden)
    with pytest.raises(source.SourceError, match="isolation"):
        source.change_live(app.bin, b"synthetic patch")
