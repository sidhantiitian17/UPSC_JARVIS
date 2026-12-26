"""M16.6 offline switch (specs/study-ai-gateway.feature): local-only degradation, not a kill switch.

Safe default pending the owner's decision: offline keeps a model on this computer
working, stops every online/forwarding AI and speech request, and stops non-AI
network work (current-affairs checks, lecture search, booklet downloads). Mode
"off" stays the kill switch for all AI. No model is bundled.
"""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.lecture_search import SECRET_NAME as YOUTUBE_KEY
from jarvis.llm import policy
from jarvis.llm.client import AIUnavailable
from jarvis.llm.types import Message, ProviderResult

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
ASK = [Message("user", "What is a money bill?")]


class Fake:
    def __init__(self, calls, name, kind):
        self.calls, self.name, self.kind = calls, name, kind

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(self.name)
        return ProviderResult(f"answer from {self.name}", 1, 1, model)


@pytest.fixture
def app(tmp_path):
    calls = []

    def builder(routing, secrets):
        return {
            name: Fake(calls, name, spec.kind)
            for name, spec in routing.providers.items()
            if spec.is_enabled and (not spec.api_key_secret or secrets.has(spec.api_key_secret))
        }

    client = TestClient(create_app(TOKEN, data_dir=tmp_path, provider_builder=builder))
    state = client.app.state.jarvis
    state.run_in_background = lambda work: work()
    for spec in state.base_routing.providers.values():
        if spec.kind == "local":
            spec.enabled = True
    state.secrets.set("gemini_key", "value-of-gemini_key")
    state.rebuild_llm()
    policy.save(
        state.conn,
        policy.PolicyData(mode="online", consent=state.ai_policy.consent_digest(), offline=True),
    )
    return client, state, calls


def test_offline_keeps_the_local_model_and_never_calls_online(app):
    _client, state, calls = app
    assert state.ai_policy.blocked() is None
    assert state.ai_policy.online() is False
    assert state.study_llm("ask", ASK, cache_enabled=False).provider == "ollama"
    assert calls == ["ollama"]
    # The generic ping ladder is local-first; offline must not fall through to Gemini.
    assert state.llm.complete("ping", ASK, cache_enabled=False).provider == "ollama"
    assert calls == ["ollama", "ollama"]


def test_offline_without_a_local_model_says_offline_and_calls_nothing(app):
    _client, state, calls = app
    for spec in state.base_routing.providers.values():
        if spec.kind == "local":
            spec.enabled = False
    state.rebuild_llm()
    with pytest.raises(AIUnavailable) as error:
        state.study_llm("ask", ASK, cache_enabled=False)
    assert error.value.reason == "offline"
    assert "offline" in error.value.message
    assert calls == []


def test_off_is_still_the_kill_switch_for_local_too(app):
    _client, state, calls = app
    policy.save(state.conn, policy.PolicyData(mode="off", offline=True))
    with pytest.raises(AIUnavailable) as error:
        state.study_llm("ask", ASK, cache_enabled=False)
    assert error.value.reason == "off"
    assert calls == []


def test_turning_offline_off_restores_online(app):
    _client, state, calls = app
    policy.save(state.conn, policy.load(state.conn).model_copy(update={"offline": False}))
    assert state.ai_policy.online() is True
    # Local is tried first online too; take it away and Gemini answers again.
    for spec in state.base_routing.providers.values():
        if spec.kind == "local":
            spec.enabled = False
    state.rebuild_llm()
    assert state.study_llm("ask", ASK, cache_enabled=False).provider == "gemini"
    assert calls == ["gemini"]


def test_offline_stops_non_ai_network_work(app):
    client, state, _calls = app
    fetch = client.post("/current-affairs/fetch", headers=H, json={"opt_in": True})
    assert fetch.status_code == 503
    assert "offline" in fetch.json()["detail"]

    download = client.post("/pyq/lab/booklets/gs16/download", headers=H)
    assert download.status_code == 503
    assert "offline" in download.json()["detail"]


def test_offline_stops_lecture_search_without_spending_the_budget(app):
    client, state, _calls = app
    state.conn.execute(
        "insert into syllabus_node(id,title,kind,paper) values ('x.polity','Polity','topic','GS2')"
    )
    state.secrets.set(YOUTUBE_KEY, "a" * 32)
    preview = client.post(
        "/lecture-search/preview", headers=H, json={"topic_id": "x.polity", "language": "en"}
    ).json()
    approved = client.post(
        "/lecture-search/approve",
        headers=H,
        json={"preview_id": preview["preview_id"], "approved": True},
    ).json()
    reply = client.post(
        "/lecture-search/mcp",
        headers=H,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                    "io.modelcontextprotocol/clientCapabilities": {},
                },
                "name": "find_youtube_lecture",
                "arguments": {"approval_id": approved["approval_id"]},
            },
        },
    ).json()
    assert reply["result"]["isError"] is True
    assert "offline" in reply["result"]["content"][0]["text"]
    setup = client.get("/lecture-search/setup", headers=H).json()
    assert setup["remaining_today"] == 10
