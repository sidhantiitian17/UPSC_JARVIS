"""The study AI switch: mode, consent, offline, queue, images and the owner's free router."""

import json
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.brain.context_pack import MAX_CHARS, build_context_pack
from jarvis.llm import policy, queue
from jarvis.llm.client import AIUnavailable
from jarvis.llm.coach_router import ROUTER
from jarvis.llm.providers import GeminiProvider, OpenAICompatProvider
from jarvis.llm.types import MAX_IMAGE_BYTES, Image, Message, ProviderError, ProviderResult
from jarvis.state import AppState

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 16
ASK = [Message("system", "Answer briefly."), Message("user", "What is a money bill?")]
TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
LATER_TASKS = (
    "ask gate_mcq application_mcq ca_digest ca_quiz mains_eval essay_eval mains_question transcribe_image "
    "weekly_review interview_questions interview_eval opinion_draft lecture_gate lecture_ask decision_teacher"
).split()


class Net:
    """Fake providers for whatever the routing asks for; records who was called with what."""

    def __init__(self):
        self.calls: list[tuple[str, list[Message]]] = []
        self.down: set[str] = set()
        self.on_call = lambda name: None

    def build(self, routing, secrets):
        out = {}
        for name, spec in routing.providers.items():
            if spec.is_enabled and (not spec.api_key_secret or secrets.has(spec.api_key_secret)):
                out[name] = _Fake(self, name, spec.kind)
        return out

    @property
    def names(self):
        return [n for n, _ in self.calls]


class _Fake:
    def __init__(self, net, name, kind):
        self.net, self.name, self.kind = net, name, kind

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.net.calls.append((self.name, messages))
        self.net.on_call(self.name)
        if self.name in self.net.down:
            raise ProviderError("unavailable")
        return ProviderResult(f"answer from {self.name}", 5, 7, model)


@pytest.fixture
def net():
    return Net()


@pytest.fixture
def state(tmp_path, net):
    s = AppState.create(tmp_path, provider_builder=net.build)
    s.run_in_background = lambda work: work()
    yield s
    s.conn.close()


def go_online(state, **extra):
    data = policy.PolicyData(mode="online", consent=state.ai_policy.consent_digest(), **extra)
    policy.save(state.conn, data)


def keys(state, *names):
    for n in names:
        state.secrets.set(n, f"value-of-{n}")
    state.rebuild_llm()


def refused(state, **kw):
    with pytest.raises(AIUnavailable) as e:
        state.study_llm("ask", ASK, **kw)
    return e.value


def test_new_profile_is_local_and_contacts_no_online_provider(state, net):
    keys(state, "gemini_key", "omniroute_key")
    assert policy.load(state.conn).mode == "local"
    error = refused(state)
    assert error.reason == "local_only" and error.message
    assert net.calls == []


def test_every_later_task_has_a_ladder(state):
    assert set(LATER_TASKS) <= set(state.routing.tasks)


def test_online_needs_the_current_consent(state, net):
    keys(state, "gemini_key")
    policy.save(state.conn, policy.PolicyData(mode="online", consent="stale"))
    assert refused(state).reason == "consent_required"
    assert net.calls == []
    go_online(state)
    assert state.study_llm("ask", ASK).provider == "gemini"


@pytest.mark.parametrize("change", [{"mode": "off"}, {"offline": True}])
def test_off_and_offline_stop_study_calls_and_the_ping(state, net, change):
    keys(state, "gemini_key")
    go_online(state)
    policy.save(state.conn, policy.load(state.conn).model_copy(update=change))
    assert refused(state).reason == next(iter(change)).replace("mode", "off")
    for task in ("ping", "ask", "tag_chunk"):
        with pytest.raises(AIUnavailable):
            state.llm.complete(task, ASK)
    assert net.calls == []


def test_an_unreadable_choice_is_off(state):
    state.conn.execute("insert into setting(key,value_json) values (?,?)", (policy.SETTING, "{"))
    assert refused(state).reason == "off"


def test_switching_offline_stops_the_rest_of_the_ladder(state, net):
    keys(state, "gemini_key", "omniroute_key")
    go_online(state)
    net.down = {"omniroute"}
    data = policy.load(state.conn).model_copy(update={"offline": True})
    net.on_call = lambda name: policy.save(state.conn, data)
    assert refused(state).reason == "offline"
    assert net.names == ["omniroute"]


def test_the_profile_joins_the_first_system_message(state, net):
    keys(state, "gemini_key")
    go_online(state)
    state.study_llm("ask", ASK)
    sent = net.calls[0][1]
    assert [m.role for m in sent] == ["system", "user"]
    assert sent[0].content.startswith("Answer briefly.") and "STUDENT:" in sent[0].content


def test_study_llm_refuses_to_run_under_the_app_lock_or_with_a_saved_key(state, net):
    keys(state, "gemini_key")
    go_online(state)
    with state.lock, pytest.raises(RuntimeError):
        state.study_llm("ask", ASK)
    with pytest.raises(AIUnavailable) as e:
        state.study_llm("ask", [Message("user", "my key is value-of-gemini_key")])
    assert e.value.reason == "contains_secret" and net.calls == []


def test_a_saved_daily_limit_from_an_older_profile_is_ignored(state, net):
    keys(state, "gemini_key", "omniroute_key")
    go_online(state)
    # An older version saved provider daily limits in this row; they limit nothing now.
    row = json.loads(
        state.conn.execute("select value_json from setting where key=?", (policy.SETTING,)).fetchone()[0]
    )
    row["daily_limits"] = {"omniroute": 0, "gemini": 0}
    state.conn.execute(
        "update setting set value_json=? where key=?", (json.dumps(row), policy.SETTING)
    )
    got = [state.study_llm("ask", ASK, cache_enabled=False).provider for _ in range(3)]
    assert got == ["omniroute", "omniroute", "omniroute"]


def test_nothing_is_retried_after_the_owner_switches_ai_off(state, net, monkeypatch):
    monkeypatch.setattr("jarvis.llm.client.RETRY_PAUSE", 0)
    keys(state, "gemini_key")
    go_online(state)

    def fail(_name):
        policy.save(state.conn, policy.load(state.conn).model_copy(update={"mode": "off"}))
        raise ProviderError("unavailable", "HTTP 500", status=500)

    net.on_call = fail
    refused(state)
    assert net.names == ["gemini"]


# --- images ---


def test_images_go_only_to_a_provider_that_reads_them(state, net):
    keys(state, "gemini_key", "omniroute_key")
    go_online(state)
    photo = [Message("user", "Read this", (Image("image/png", PNG),))]
    assert state.study_llm("ask", photo).provider == "gemini"
    state.secrets.set("gemini_key", "")
    state.rebuild_llm()
    with pytest.raises(AIUnavailable) as e:
        state.study_llm("ask", [Message("user", "Read that", photo[0].images)])
    assert e.value.reason == "no_vision"
    assert net.names == ["gemini"]
    policy.save(state.conn, policy.load(state.conn).model_copy(update={"image_providers": ["omniroute"]}))
    assert state.study_llm("ask", photo, cache_enabled=False).provider == "omniroute"


def test_bad_images_are_refused_before_any_call(state, net):
    for mime, data in (
        ("image/gif", b"GIF89a"),
        ("image/png", b"not a png"),
        ("image/png", PNG + b"0" * MAX_IMAGE_BYTES),
    ):
        with pytest.raises(ValueError):
            Image(mime, data)
    with pytest.raises(ValueError):
        state.study_llm("ask", [Message("user", "x", (Image("image/png", PNG),) * 5)])
    assert net.calls == []


def test_both_adapters_send_the_image():
    seen = []

    def handler(request):
        body = json.loads(request.content)
        seen.append(body)
        if "contents" in body:
            parts = [{"text": "hidden", "thought": True}, {"text": "a"}, {"text": "b"}]
            return httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    message = [Message("user", "Read", (Image("image/png", PNG),))]
    reply = GeminiProvider("g", "k", client=client).complete(message, model="m")
    assert reply.text == "ab"  # every answer part, without the thinking
    OpenAICompatProvider("o", "https://r.example.test/v1", "recurring_free", client=client).complete(
        message, model="m"
    )
    assert seen[0]["contents"][0]["parts"][1]["inlineData"]["mimeType"] == "image/png"
    assert seen[1]["messages"][0]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")


# --- queue ---


def test_failed_request_is_replayed_after_the_provider_recovers(state, net):
    keys(state, "gemini_key")
    go_online(state)
    net.down = {"gemini"}
    waiting = refused(state, queue_on_failure=True).queue_id
    assert waiting and queue.items(state.conn)[0].status == "pending"
    net.down = set()
    state.study_llm("ask", [Message("user", "Another question")])  # an answer triggers the retry
    assert queue.result(state.conn, waiting).text == "answer from gemini"
    stored = state.conn.execute("select request_json from llm_queue").fetchone()[0]
    assert "money bill" not in stored


def test_retry_limit_and_discard(state, net):
    keys(state, "gemini_key")
    go_online(state)
    net.down = {"gemini"}
    refused(state, queue_on_failure=True)
    for _ in range(queue.MAX_TRIES):
        state.replay_queue()
    item = queue.items(state.conn)[0]
    assert (item.status, item.tries) == ("failed", queue.MAX_TRIES)
    before = len(net.calls)
    state.replay_queue()
    assert len(net.calls) == before
    assert queue.discard(state.conn, item.id) == 1 and queue.items(state.conn) == []


def test_nothing_queued_is_sent_unless_online(state, net):
    keys(state, "gemini_key")
    go_online(state)
    net.down = {"gemini"}
    refused(state, queue_on_failure=True)
    net.calls.clear()
    policy.save(state.conn, policy.PolicyData(mode="local"))
    with pytest.raises(AIUnavailable):
        state.replay_queue()
    assert net.calls == []


# --- context pack ---


def test_context_pack_has_the_exam_date_and_plan_but_nothing_private(state):
    now = datetime(2027, 1, 2, 12).astimezone()
    assert "exam_date=not set" in build_context_pack(state.conn, now)
    state.conn.execute(
        "insert into syllabus_node(id,title,paper,kind) values ('X.Y','Polity basics','GS2','subject')"
    )
    blocks = [{"kind": "study", "subject_id": "X.Y", "minutes": 90, "note": "PRIVATE NOTE"}]
    for key, value in (
        ("exam_date", "2027-01-12"),
        ("plan:2027-01-02", {"blocks": blocks}),
        ("vault_path", "C:/Users/me/PRIVATE"),
    ):
        state.conn.execute("insert into setting(key,value_json) values (?,?)", (key, json.dumps(value)))
    pack = build_context_pack(state.conn, now)
    assert "2027-01-12 (10 days left)" in pack and "Polity basics 90m" in pack
    assert "PRIVATE" not in pack and len(pack) <= MAX_CHARS


# --- the settings API and a real local router ---


class _Router(BaseHTTPRequestHandler):
    """Behaves like FreeLLMAPI or OmniRoute on this PC: Bearer key, /v1/chat/completions, routed model."""

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.seen.append((self.path, body))
        ok = self.server.accept_any or self.headers.get("Authorization") == "Bearer freellmapi-test-key"
        reply = {
            "model": "some-free-model",
            "choices": [{"message": {"role": "assistant", "content": "routed answer"}}],
            "usage": {"prompt_tokens": 3, "completion_tokens": 2},
        }
        raw = json.dumps(reply if ok else {"error": "bad key"}).encode()
        self.send_response(200 if ok else 401)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args):
        pass


@pytest.fixture
def free_router():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Router)
    server.seen, server.accept_any = [], False
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()
    server.server_close()


def test_a_free_router_works_end_to_end(tmp_path, free_router):
    app = create_app(TOKEN, data_dir=tmp_path)
    client = TestClient(app)
    base = f"http://127.0.0.1:{free_router.server_port}/v1"
    saved = client.put("/coach/setup", headers=H, json={"base_url": base, "model": "auto"}).json()
    key = {"value": "freellmapi-test-key"}
    assert client.put(f"/secrets/{saved['secret_name']}", headers=H, json=key).status_code == 200

    # Saving a key alone sends no study text; a router on this PC still counts as online.
    current = client.get("/study-ai", headers=H).json()
    assert current["mode"] == "local"
    assert {"name": ROUTER, "address": base} in current["notice"]["destinations"]
    state = app.state.jarvis
    assert refused(state).reason == "local_only" and free_router.seen == []

    assert client.put("/study-ai", headers=H, json={"mode": "online"}).status_code == 409
    accept = {"mode": "online", "accept_notice": current["notice"]["digest"]}
    assert client.put("/study-ai", headers=H, json=accept).json()["online_ready"] is True
    result = state.study_llm("ask", ASK)
    assert (result.text, result.provider, result.reported_model) == (
        "routed answer",
        ROUTER,
        "some-free-model",
    )
    path, body = free_router.seen[0]
    assert path == "/v1/chat/completions" and body["model"] == "auto" and body["stream"] is False
    assert client.get("/study-ai", headers=H).json()["calls_today"] == {ROUTER: 1}
    ping = client.post("/llm/test", headers=H).json()
    assert ping["ok"] and ping["provider"] == ROUTER

    # A new address needs a new consent.
    client.put("/coach/setup", headers=H, json={"base_url": base, "model": "auto"})
    client.put("/coach/setup", headers=H, json={"base_url": "https://r.example.test/v1", "model": "auto"})
    assert client.get("/study-ai", headers=H).json()["consent_needed"] is True


def test_api_validation_queue_and_telegram_names(tmp_path):
    client = TestClient(create_app(TOKEN, data_dir=tmp_path))
    assert client.get("/study-ai").status_code == 401
    for body in (
        {"daily_limits": {"nobody": 1}},
        {"daily_limits": {"gemini": -1}},
        {"image_providers": ["nobody"]},
        {"mode": "always"},
    ):
        assert client.put("/study-ai", headers=H, json=body).status_code == 422
    got = client.put("/study-ai", headers=H, json={"offline": True}).json()
    assert got["offline"] and "daily_limits" not in got
    assert client.post("/study-ai/queue/replay", headers=H).status_code == 409
    assert client.get("/study-ai/queue", headers=H).json() == []
    assert client.delete("/study-ai/queue", headers=H).json() == {"removed": 0}
    assert client.post("/llm/test", headers=H).json()["ok"] is False
    ok = {
        "telegram_api_id": "12345",
        "telegram_api_hash": "a" * 32,
        "telegram_bot_token": "123456:" + "a" * 35,
    }
    for name, value in ok.items():
        assert client.put(f"/secrets/{name}", headers=H, json={"value": "no way"}).status_code == 422
        assert client.put(f"/secrets/{name}", headers=H, json={"value": value}).status_code == 200


def test_local_ollama_answers_study_tasks_without_going_online(tmp_path, free_router):
    app = create_app(TOKEN, data_dir=tmp_path)
    client, state = TestClient(app), app.state.jarvis
    free_router.accept_any = True
    endpoint = f"http://127.0.0.1:{free_router.server_port}/v1"
    body = {"endpoint": endpoint, "model": "llama3.2:3b", "study_enabled": False}
    for enabled in (False, True):
        body |= {
            "revision": client.get("/settings/local-model", headers=H).json()["revision"],
            "study_enabled": enabled,
        }
        assert client.put("/settings/local-model", headers=H, json=body).status_code == 200
        if not enabled:
            assert refused(state).reason in {"no_provider", "local_only"} and free_router.seen == []
    assert state.study_llm("ask", ASK).provider == "owner-local"
    client.put("/study-ai", headers=H, json={"offline": True})
    # Offline is local-only, not a kill switch: the model on this PC still answers.
    assert state.study_llm("ask", ASK, cache_enabled=False).provider == "owner-local"
    assert len(free_router.seen) == 2


def test_offline_stops_the_coach_and_speech_routes(tmp_path):
    client = TestClient(create_app(TOKEN, data_dir=tmp_path))
    client.put("/study-ai", headers=H, json={"offline": True})
    calls = {
        "/coach/ask": {"revision": "r", "question": "Next?", "approved": True},
        "/speech/synthesize": {"revision": "r", "text": "Hello", "approved": True},
    }
    for path, body in calls.items():
        reply = client.post(path, headers=H, json=body)
        assert (reply.status_code, reply.json()["detail"]) == (503, policy.REASONS["offline"]), path


@pytest.mark.parametrize("boundary", ["retry", "schema_repair"])
@pytest.mark.parametrize("revocation", ["offline", "consent"])
def test_ordinary_provider_checks_policy_again_before_every_dispatch(
    state, net, monkeypatch, boundary, revocation
):
    monkeypatch.setattr("jarvis.llm.client.RETRY_PAUSE", 0)
    keys(state, "gemini_key")
    go_online(state)

    def revoke(_name):
        if len(net.calls) == 1:
            change = {"offline": True} if revocation == "offline" else {"consent": "revoked"}
            policy.save(state.conn, policy.load(state.conn).model_copy(update=change))
            if boundary == "retry":
                raise ProviderError("unavailable", status=500)

    net.on_call = revoke
    schema = {"type": "object"} if boundary == "schema_repair" else None
    error = refused(state, json_schema=schema, cache_enabled=False)
    assert error.reason == ("offline" if revocation == "offline" else "consent_required")
    assert net.names == ["gemini"]
    assert policy.calls_today(state.conn) == {"gemini": 1}


def test_an_invalid_response_is_repaired_without_an_app_daily_budget(state, net):
    keys(state, "gemini_key")
    go_online(state)
    assert refused(state, json_schema={"type": "object"}, cache_enabled=False).reason == "failed"
    assert net.names == ["gemini", "gemini"]  # the repair call was not capped by the app
    assert policy.calls_today(state.conn) == {"gemini": 2}
