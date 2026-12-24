"""Exercise the actual authenticated app through an owned HTTP loopback fixture; no model or key."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_mains_feedback import ANSWER, AUTH, STATUS, TOKEN, VALID, make_providers, start, submit


@pytest.fixture
def listener(monkeypatch):
    captured = []
    release = threading.Event()
    block = threading.Event()
    arrived = threading.Event()

    class ReusableServer(ThreadingHTTPServer):
        daemon_threads = True

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            captured.append((self.path, dict(self.headers.items()), json.loads(body)))
            arrived.set()
            if block.is_set():
                release.wait(timeout=5)
            if self.path == "/redirect/chat/completions":
                self.send_response(307)
                self.send_header(
                    "Location", f"http://127.0.0.1:{self.server.server_port}/v1/chat/completions"
                )
                self.end_headers()
                return
            payload = json.dumps(
                {
                    "choices": [{"message": {"content": json.dumps({"suggestions": [VALID]})}}],
                }
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *_args):
            pass

    with ReusableServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}"
        monkeypatch.setenv("HTTPS_PROXY", f"{base}/proxy-trap")
        monkeypatch.setenv("HTTP_PROXY", f"{base}/proxy-trap")
        monkeypatch.setenv("ALL_PROXY", f"{base}/proxy-trap")
        monkeypatch.setenv("NO_PROXY", "")
        try:
            yield base, captured, block, arrived, release
        finally:
            release.set()
            server.shutdown()
            thread.join(timeout=2)


def app_for(
    tmp_path,
    base,
    *,
    task=True,
    kind="local",
    key_secret=None,
    extra_step=False,
    enabled=True,
    base_override=None,
):
    route = {
        "providers": {
            "chosen": {
                "type": "openai_compat",
                "kind": kind,
                "base_url": base_override or base,
                "api_key_secret": key_secret,
                "enabled": enabled,
            },
            "remote": {
                "type": "openai_compat",
                "kind": "recurring_free",
                "base_url": "https://example.invalid/v1",
            },
        },
        "tasks": {"mains_feedback": {"ladder": [{"provider": "chosen", "model": "local-fixture:4b"}]}}
        if task
        else {},
    }
    if extra_step:
        route["tasks"]["mains_feedback"]["ladder"].append({"provider": "remote", "model": "forbidden"})
    routing = tmp_path / "routing.json"
    routing.write_text(json.dumps(route), encoding="utf-8")
    providers = make_providers({"suggestions": [VALID]})
    app = create_app(TOKEN, data_dir=tmp_path, routing_path=routing, provider_builder=lambda *_: providers)
    return TestClient(app, headers=AUTH), app.state.jarvis, providers


def consent(attempt, base):
    return {
        "allow_local_model": True,
        "revision": attempt["revision"],
        "provider": "chosen",
        "model": "local-fixture:4b",
        "endpoint": base,
    }


def test_real_loopback_call_has_explicit_scope_and_leaves_no_persisted_feedback(tmp_path, listener):
    base, captured, *_ = listener
    base += "/v1"
    chosen, state, providers = app_for(tmp_path, base)
    with chosen as client:
        ready = client.get(STATUS).json()
        assert ready == {
            "available": True,
            "mode": "local-model",
            "provider": "chosen",
            "model": "local-fixture:4b",
            "endpoint": base,
        }
        url, original = submit(client)
        ratings = {item["id"]: 3 for item in original["rubric"]["criteria"]}
        attempt = client.put(
            f"{url}/review",
            json={
                "revision": original["revision"],
                "ratings": ratings,
                "note": "NEVER-SEND-PRIVATE-REVIEW",
            },
        ).json()
        scope = consent(attempt, base)
        for body, code in (
            ({"allow_local_model": True}, 422),
            ({**scope, "allow_local_model": False}, 400),
            ({**scope, "revision": original["revision"]}, 409),
            ({**scope, "model": "changed"}, 409),
            ({**scope, "endpoint": "http://127.0.0.1:1/v1"}, 409),
            ({**scope, "provider": "some-other-process"}, 409),
        ):
            assert client.post(f"{url}/feedback", json=body).status_code == code
        assert not captured
        response = client.post(f"{url}/feedback", json=scope)
        assert response.status_code == 200, response.text
        assert response.json()["mode"] == "local-model"
        assert response.json()["suggestions"][0]["excerpt"] == ANSWER
        assert client.get(url).json() == attempt
        for table in ("llm_cache", "llm_queue", "llm_usage"):
            assert state.conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
    assert all(not provider.calls for provider in providers.values())
    assert len(captured) == 1
    path, headers, body = captured[0]
    assert path == "/v1/chat/completions"
    assert headers["Host"] == base.split("://")[1].split("/")[0] and "Authorization" not in headers
    assert body["model"] == "local-fixture:4b"
    assert ANSWER in body["messages"][1]["content"]
    assert TOKEN not in json.dumps(body) and "NEVER-SEND-PRIVATE-REVIEW" not in json.dumps(body)


@pytest.mark.parametrize(
    "settings",
    [
        {"task": False},
        {"kind": "recurring_free"},
        {"key_secret": "forbidden"},
        {"extra_step": True},
        {"enabled": False},
        {"base_override": "http://localhost:11434/v1"},
        {"base_override": "http://192.0.2.1:11434/v1"},
    ],
)
def test_invalid_or_missing_feedback_configuration_refuses_without_contact(tmp_path, listener, settings):
    base, captured, *_ = listener
    test_client, _, providers = app_for(tmp_path, base, **settings)
    with test_client as client:
        assert client.get(STATUS).json() == {"available": False, "mode": "unavailable"}
        url, attempt = submit(client)
        assert client.post(f"{url}/feedback", json=consent(attempt, base)).status_code == 503
    assert not captured and all(not provider.calls for provider in providers.values())


def test_redirect_is_not_followed_or_fallen_back(tmp_path, listener):
    base, captured, *_ = listener
    base += "/redirect"
    test_client, state, providers = app_for(tmp_path, base)
    with test_client as client:
        url, attempt = submit(client)
        assert client.post(f"{url}/feedback", json=consent(attempt, base)).status_code == 503
        assert state.conn.execute("select count(*) from llm_queue").fetchone()[0] == 0
    assert [path for path, _, _ in captured] == ["/redirect/chat/completions"]
    assert all(not provider.calls for provider in providers.values())


def test_pending_result_is_discarded_when_the_attempt_is_deleted(tmp_path, listener):
    base, captured, block, arrived, release = listener
    base += "/v1"
    block.set()
    test_client, state, _ = app_for(tmp_path, base)
    replies = []
    with test_client as client:
        url, attempt = submit(client)
        thread = threading.Thread(
            target=lambda: replies.append(client.post(f"{url}/feedback", json=consent(attempt, base))),
            daemon=True,
        )
        thread.start()
        assert arrived.wait(timeout=3), "No explicitly approved loopback request arrived"
        assert thread.is_alive()
        assert client.delete(f"{url}?confirm=yes").status_code == 204
        assert thread.is_alive(), "Other app requests must not wait for the model call"
        release.set()
        thread.join(timeout=3)
        assert len(replies) == 1
        assert replies[0].status_code == 404 and ANSWER not in replies[0].text
        assert state.conn.execute("select count(*) from llm_usage").fetchone()[0] == 0
    assert len(captured) == 1


def test_even_a_fully_approved_draft_does_not_send(tmp_path, listener):
    base, captured, *_ = listener
    test_client, _, _ = app_for(tmp_path, base)
    with test_client as client:
        url, attempt = start(client)
        assert client.post(f"{url}/feedback", json=consent(attempt, base)).status_code == 409
    assert not captured


def test_pending_result_is_discarded_when_scope_changes_and_parallel_click_refuses(tmp_path, listener):
    base, captured, block, arrived, release = listener
    base += "/v1"
    block.set()
    test_client, state, _ = app_for(tmp_path, base)
    replies = []
    with test_client as client:
        url, attempt = submit(client)
        scope = consent(attempt, base)
        thread = threading.Thread(
            target=lambda: replies.append(client.post(f"{url}/feedback", json=scope)),
            daemon=True,
        )
        thread.start()
        assert arrived.wait(timeout=3)
        assert client.post(f"{url}/feedback", json=scope).status_code == 409
        with state.lock:
            state.routing.tasks["mains_feedback"].ladder[0].model = "different-local-model"
        assert client.get(STATUS).json()["model"] == "different-local-model"
        release.set()
        thread.join(timeout=3)
        assert len(replies) == 1
        assert replies[0].status_code == 409
        assert ANSWER not in replies[0].text
    assert len(captured) == 1
