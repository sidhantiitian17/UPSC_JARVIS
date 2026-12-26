"""WU-P01-813: mods written through the owner's own AI plan (specs/own-plans.feature). No model is real."""

import json
import time

import pytest

from jarvis.brain.agent import plans
from jarvis.brain.upgrades import own_plan, service
from jarvis.llm import policy
from jarvis.mods import packages
from tests import test_own_plans
from tests.test_app_upgrades import CODE, MOD
from tests.test_own_plans import sign_in

app, program = test_own_plans.app, test_own_plans.program  # fixtures

WISH = "Show due cards in a band"


def mod(script=CODE, sheet=None, **changes):
    reply = {"mod.json": {**MOD, **changes}, "script": script}
    return json.dumps(reply if sheet is None else {**reply, "style": sheet})


class Builder:
    def __init__(self, app, program):
        self.app, self.program, self.service = app, program, app.state.upgrades
        self.account = program.plan

    def choose(self, account=None):
        self.account = account or self.program.plan
        return self.app.call("PUT", "/upgrades/config", {"engine": self.account})

    def ask(self, requirement=WISH, status=200, **more):
        return self.app.call("POST", "/upgrades", {"requirement": requirement, **more}, status)

    def job(self):
        return self.app.call("GET", "/upgrades")["jobs"][0]

    def start(self, digest=None, status=200):
        job = self.job()
        body = {"digest": digest or job["plan"]["digest"], "confirmed": True}
        return self.app.call("POST", f"/upgrades/{job['id']}/start", body, status)

    def finish(self):
        self.service.wait(60)
        job = self.job()
        assert job["state"] not in service.BUSY
        return job

    def build(self, requirement=WISH, **more):
        self.ask(requirement, **more)
        self.start()
        return self.finish()

    def drafts(self):
        return [d for d in self.app.call("GET", "/mod-packages")["drafts"] if d["source"] == "drop"]


@pytest.fixture
def builder(app, program, monkeypatch):
    monkeypatch.delenv(packages.SAFE_MODE_ENV, raising=False)
    app.connect(program)
    made = Builder(app, program)
    made.choose()
    yield made
    made.service.close()
    made.service.wait(20)


def test_a_plan_writes_a_mod_that_waits_for_the_owner(builder):
    builder.program.set(mod(sheet="p{}", style="mod.css"))
    view = builder.ask()
    plan = plans.PLANS[builder.program.plan]
    assert view["builder"] == plan.title and view["engine_problem"] is None
    text = view["jobs"][0]["plan"]["text"]
    for part in (WISH, plan.company, plan.program, plan.adds, "No study data", "your plan's limits"):
        assert part in text
    assert "OpenCode" not in text and builder.program.asked == []
    builder.start()
    job = builder.finish()
    assert (job["state"], job["result_mod"], job["steps"]) == ("ready", "due-clock", 1), job["message"]
    (draft,) = builder.drafts()
    assert draft["id"] == "due-clock" and draft["status"] == "new"
    assert builder.app.call("GET", "/mod-packages")["mods"] == []  # nothing is installed or run

    (asked,) = builder.program.asked
    assert WISH in asked["stdin"] and "jarvis.start" in asked["rules"] and "study.today" in asked["rules"]
    assert WISH not in " ".join(asked["args"]) and asked["files"] == ["rules.txt"]


def test_study_data_and_other_saved_text_are_not_sent(builder):
    builder.app.call("POST", "/agent/chat", {"message": "my secret topic is zebra", "ui": {}})
    builder.program.set(mod())
    builder.build()
    (asked,) = builder.program.asked
    assert "zebra" not in asked["stdin"] + asked["rules"]


def test_the_chosen_account_is_named_and_used(builder):
    app, name = builder.app, builder.program.plan
    app.call("POST", f"/agent/plans/{name}/second", {"name": "Work"})
    sign_in(app, builder.program, f"{name}-2")
    builder.program.set(mod())
    builder.choose(f"{name}-2")
    before = len(builder.program.started)
    builder.ask()
    assert "“Work”" in builder.job()["plan"]["text"]
    builder.start()
    assert builder.finish()["state"] == "ready"
    owns = {run["own"] for run in builder.program.started[before:]}
    assert len(owns) == 1 and None not in owns


def test_a_refused_mod_goes_back_with_the_reason(builder):
    builder.program.set("Sure!", mod(capabilities=["everything"]), mod())
    job = builder.build()
    assert job["state"] == "ready" and job["steps"] == 3
    second, third = (a["stdin"] for a in builder.program.asked[1:])
    assert "JSON" in second and "capabilities" in third


def test_after_three_refused_answers_it_stops_and_nothing_is_kept(builder):
    builder.program.set(mod(capabilities=["everything"]))
    job = builder.build()
    assert job["state"] == "failed" and "capabilities" in job["message"]
    assert len(builder.program.asked) == own_plan.ROUNDS == job["max_steps"] == 3
    assert builder.drafts() == []


@pytest.mark.parametrize(
    "reply",
    [
        mod(entry="../../mod.js"),
        mod(entry="C:\\\\mod.js"),
        json.dumps({"mod.json": MOD, "script": CODE, "../x": "y"}),
        json.dumps({"mod.json": MOD, "script": ["a"]}),
        json.dumps([MOD]),
        json.dumps({"mod.json": MOD, "script": "\ud800"}),
        mod(script="x" * (packages.MAX_BYTES + 1)),
        mod(sheet="p{}"),  # a style sheet mod.json does not name
    ],
)
def test_no_answer_can_write_another_file(builder, tmp_path, reply):
    builder.program.set(reply)
    before = {p for p in tmp_path.rglob("*") if p.suffix in (".js", ".css")}
    job = builder.build()
    assert job["state"] == "failed", job
    assert {p for p in tmp_path.rglob("*") if p.suffix in (".js", ".css")} == before


def test_changing_a_mod_sends_its_files_and_keeps_its_id(builder):
    builder.program.set(mod())
    builder.build()
    builder.app.call("POST", "/mod-packages/install", {"source": "drop", "id": "due-clock"})
    script = "jarvis.start(() => { /* new */ })\n"
    builder.program.set(mod(id="other"), mod(script=script, version="1.1.0"))
    (builder.program.home / "asked.jsonl").unlink()
    job = builder.build("Make the band smaller", mod_id="due-clock")
    assert job["state"] == "ready" and job["steps"] == 2, job["message"]
    first, second = builder.program.asked
    assert (
        "due-clock" in first["stdin"]
        and json.dumps(CODE)[1:-1]
        in json.loads(first["stdin"][first["stdin"].rindex("\n[") + 1 :])[0]["text"]
    )
    assert "id must stay" in second["stdin"]


# --- One tap is one run ---------------------------------------------------------------------------


def test_a_start_works_once_and_needs_what_was_shown(builder):
    builder.program.set("no", "no", "no", mod())
    builder.ask()
    digest = builder.job()["plan"]["digest"]
    builder.start("0" * 64, status=409)
    builder.start(digest)
    assert builder.finish()["state"] == "failed"
    builder.start(digest, status=409)
    assert len(builder.program.asked) == 3


def test_another_model_or_account_needs_a_fresh_look(builder):
    builder.ask()
    digest = builder.job()["plan"]["digest"]
    builder.app.call("PUT", f"/agent/plans/{builder.program.plan}/model", {"model": "small-model"})
    builder.start(digest, status=409)
    assert builder.program.asked == []


def hanging(builder):
    limit = time.monotonic() + 20
    while not (builder.program.home / "hanging").exists() and time.monotonic() < limit:
        time.sleep(0.05)


@pytest.mark.parametrize("how", ["cancel", "offline", "signed_out", "close"])
def test_a_running_program_is_ended(builder, how):
    builder.program.set(mod(), hang=True)
    builder.ask()
    builder.start()
    hanging(builder)
    started = time.monotonic()
    view = builder.app.call("GET", "/upgrades")
    assert view["busy"] and builder.program.plan  # the progress strip reads this
    if how == "cancel":
        builder.app.call("POST", f"/upgrades/{builder.job()['id']}/cancel")
    elif how == "offline":
        with builder.app.state.lock:
            policy.save(builder.app.state.conn, policy.PolicyData(offline=True))
    elif how == "signed_out":
        builder.app.call("DELETE", f"/agent/plans/{builder.program.plan}")
    else:
        builder.service.close()
    job = builder.finish()
    assert job["state"] == "cancelled" and time.monotonic() - started < 15
    assert builder.drafts() == []


@pytest.mark.parametrize(
    ("status", "words", "login"),
    [(429, "limit is used up", "plan"), (401, "sign-in", "out"), (500, "did not answer", "plan")],
)
def test_limits_are_said_once_and_no_other_ai_takes_over(builder, status, words, login):
    builder.program.set("private words", fail=status)
    job = builder.build()
    assert job["state"] == "failed" and words in job["message"] and "private words" not in job["message"]
    assert len(builder.program.asked) == 1 and builder.app.script.calls == []
    assert builder.app.plan(builder.program.plan)["login"] == login


# --- What it may not do ---------------------------------------------------------------------------


def test_a_plan_never_changes_the_apps_source(builder):
    builder.ask(kind="source")
    assert "never changes the app's own source" in builder.job()["plan"]["problem"]
    builder.start(status=409)


def test_nothing_starts_when_the_switch_file_is_gone_or_mods_are_in_safe_mode(builder, tmp_path):
    builder.ask()
    builder.app.call("PUT", "/mod-packages/safe-mode", {"on": True})
    assert "safe mode" in builder.job()["plan"]["problem"]
    builder.start(status=409)
    builder.app.call("PUT", "/mod-packages/safe-mode", {"on": False})
    (tmp_path / "data" / plans.SWITCH_FILE).unlink()
    assert "not switched on" in builder.job()["plan"]["problem"]
    builder.start(status=409)
    assert builder.program.asked == []


def test_a_saved_key_never_goes_out_or_into_a_mod(builder):
    key = "synthetic-other-key-333"
    builder.app.state.secrets.set("youtube", key)
    builder.ask(f"use {key}", status=422)
    builder.program.set(mod(script=f"jarvis.start(() => {{ '{key}' }})"))
    job = builder.build()
    assert job["state"] == "failed" and key not in job["message"] and builder.drafts() == []


def test_the_agent_can_only_put_a_request_on_a_card(builder):
    app = builder.app
    turn = app.chat_run("app.request_change", requirement=WISH, kind="mod")
    (card,) = app.view()["pending"]
    assert turn["steps"][0]["status"] == "waiting" and builder.program.asked == []
    app.confirm(card)
    assert builder.job()["state"] == "draft" and builder.program.asked == []
