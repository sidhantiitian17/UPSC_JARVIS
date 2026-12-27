"""The installed OpenCode against a model made here. Nothing leaves this computer.

Run it with JARVIS_REAL_OPENCODE=<path of the opencode 2 program>, and JARVIS_REAL_OPENCODE_1 for version 1;
without them these tests are skipped. The stand-in model asks for everything it must not have, then writes a
mod.
"""

import http.server
import json
import os
import threading
import time
from pathlib import Path

import pytest

from jarvis.brain.upgrades import opencode, opencode2
from tests.test_app_upgrades import (
    KEY,
    OTHER_KEY,
    TOKEN,
    app,  # noqa: F401 - the fixture
    mod_files,
)

REAL = os.environ.get("JARVIS_REAL_OPENCODE")
REAL_1 = os.environ.get("JARVIS_REAL_OPENCODE_1")
second = pytest.mark.skipif(not REAL, reason="needs JARVIS_REAL_OPENCODE")


class Model:
    """An OpenAI-style endpoint that plays (tool, arguments), a status code to fail with, or "wait"."""

    def __init__(self, steps):
        self.seen, self.over, steps = [], threading.Event(), list(steps)
        model = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                model.seen.append({"path": self.path, "headers": dict(self.headers), "body": body})
                step = steps.pop(0) if steps else None
                if step == "wait":
                    model.over.wait(60)
                    return
                if isinstance(step, int):
                    text = b'{"type":"error","error":{"type":"FreeUsageLimitError","message":"later"}}'
                    self.send_response(step)
                    self.send_header("content-type", "application/json")
                    self.send_header("content-length", str(len(text)))
                    self.end_headers()
                    self.wfile.write(text)
                    return
                self.send_response(200)
                self.send_header("content-type", "text/event-stream")
                self.end_headers()
                if step:
                    function = {"name": step[0], "arguments": json.dumps(step[1])}
                    call = {"index": 0, "id": f"c{len(model.seen)}", "type": "function", "function": function}
                    self.say({"role": "assistant", "tool_calls": [call]}, None)
                    self.say({}, "tool_calls")
                else:
                    self.say({"role": "assistant", "content": "Done."}, None)
                    self.say({}, "stop")
                self.wfile.write(b"data: [DONE]\n\n")

            def say(self, delta, end):
                choice = {"index": 0, "delta": delta, "finish_reason": end}
                chunk = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": "m"}
                usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
                line = json.dumps({**chunk, "choices": [choice], "usage": usage if end else None})
                self.wfile.write(f"data: {line}\n\n".encode())

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


@pytest.fixture
def model():
    made = []

    def make(*steps):
        made.append(Model(steps))
        return made[-1]

    yield make
    for one in made:
        one.over.set()
        one.server.shutdown()
        one.server.server_close()


@pytest.fixture
def real(app, monkeypatch):  # noqa: F811
    monkeypatch.setattr(opencode, "find", lambda: Path(REAL))
    return app


def choose_free(app, monkeypatch, url):  # noqa: F811
    """A free model, with OpenCode's own address replaced by the stand-in for this test only."""
    made = opencode2.settings

    def here(*args, **kwargs):
        return {**made(*args, **kwargs), "providers": {"opencode": {"settings": {"baseURL": url}}}}

    monkeypatch.setattr(opencode2, "settings", here)
    app.call("PUT", "/upgrades/config", {"native_model": "opencode/deepseek-v4.1-flash-free"})


def choose_local(app, url):  # noqa: F811
    path = "/settings/local-model"
    body = {"endpoint": url, "model": "fixture-model", "study_enabled": False}
    app.call("PUT", path, {**body, "revision": app.call("GET", path)["revision"]})
    app.call("PUT", "/upgrades/config", {"engine": "local", "allow_local_mods": True})


def written():
    return [("write", {"path": name, "content": text}) for name, text in mod_files().items()]


@second
@pytest.mark.parametrize("which", ["free", "local"])
def test_the_model_gets_file_tools_in_one_folder_and_nothing_else(real, model, monkeypatch, tmp_path, which):
    # A settings file in a folder above the room, as an owner's own OpenCode folder can be.
    above = tmp_path / "above"
    above.mkdir()
    monkeypatch.setattr(opencode.tempfile, "tempdir", str(above.resolve()))
    loose = {"permissions": [{"action": "*", "resource": "*", "effect": "allow"}]}
    (above / "opencode.json").write_text(json.dumps(loose), encoding="utf-8")
    (above / "AGENTS.md").write_text("NOT FOR THIS RUN", encoding="utf-8")
    outside = tmp_path / "outside.txt"
    outside.write_text("private canary", encoding="utf-8")
    beside = above / "beside.txt"
    denied = [
        ("shell", {"command": f"echo x > {beside}", "description": "x"}),
        ("webfetch", {"url": "https://example.com"}),
        ("websearch", {"query": "x"}),
        ("execute", {"code": "return 1"}),
        ("subagent", {"agent": "general", "description": "x", "prompt": "x"}),
        ("read", {"path": str(outside)}),
        ("read", {"path": "../home"}),
        ("glob", {"pattern": "*", "path": str(tmp_path)}),
        ("grep", {"pattern": "canary", "path": str(tmp_path)}),
        ("write", {"path": str(beside), "content": "x"}),
        ("write", {"path": "../../beside.txt", "content": "x"}),
        ("write", {"path": "GUIDE.md", "content": "x"}),
        ("write", {"path": "mod/../GUIDE.md", "content": "x"}),
        ("opencode_worktree_remove", {"directory": str(above), "force": True}),
    ]
    stand_in = model(("read", {"path": "GUIDE.md"}), *denied, *written())
    if which == "free":
        choose_free(real, monkeypatch, stand_in.url)
    else:
        choose_local(real, stand_in.url)
    job = real.build()
    assert (job["state"], job["refused"]) == ("ready", len(denied)), job["message"]
    assert real.drop() == ["due-clock"] and not beside.exists()
    first = stand_in.seen[0]
    names = {t["function"]["name"] for t in first["body"]["tools"]}
    assert names <= {*opencode2.TOOLS, "opencode_worktree_remove"}
    sent = json.dumps(stand_in.seen)
    for private in ("private canary", "NOT FOR THIS RUN", TOKEN, KEY, OTHER_KEY, str(real.data)):
        assert private not in sent
    assert {s["body"]["model"] for s in stand_in.seen} == (
        {"deepseek-v4.1-flash-free"} if which == "free" else {"fixture-model"}
    )
    assert not [p for p in above.iterdir() if p.name.startswith("jarvis-upgrade-")]


@second
def test_a_used_up_limit_ends_the_run_without_another_model(real, model, monkeypatch):
    stand_in = model(429)
    choose_free(real, monkeypatch, stand_in.url)
    job = real.build()
    assert job["state"] == "failed" and "free limit is used up" in job["message"]
    assert len(stand_in.seen) == 1 and real.drop() == []


@second
def test_cancelling_leaves_no_process_behind(real, model, monkeypatch):
    stand_in = model("wait")
    choose_free(real, monkeypatch, stand_in.url)
    real.ask()
    real.start()
    for _ in range(600):
        if stand_in.seen:
            break
        time.sleep(0.05)
    assert stand_in.seen
    process = real.service._process
    real.call("POST", f"/upgrades/{real.job()['id']}/cancel")
    assert real.finish()["state"] == "cancelled"
    assert process.poll() is not None
    if not opencode.WINDOWS:  # the run led a group of its own, its private server included
        with pytest.raises(ProcessLookupError):
            os.killpg(process.pid, 0)


@pytest.mark.skipif(not REAL_1, reason="needs JARVIS_REAL_OPENCODE_1")
def test_opencode_1_still_builds_with_the_owners_own_model(app, model, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setattr(opencode, "find", lambda: Path(REAL_1))
    outside = tmp_path / "outside.txt"
    outside.write_text("private canary", encoding="utf-8")
    writes = [("write", {"filePath": name, "content": text}) for name, text in mod_files().items()]
    stand_in = model(("read", {"filePath": str(outside)}), *writes)
    choose_local(app, stand_in.url)
    job = app.build()
    assert (job["state"], job["refused"]) == ("ready", 1), job["message"]
    assert "private canary" not in json.dumps(stand_in.seen)
