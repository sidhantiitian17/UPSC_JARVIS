"""Explicit coach transport proofs; no real key or network."""

import json

import httpx
import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.llm.client import AllProvidersFailed
from jarvis.llm.coach_router import CoachRoute, ask_coach_router
from jarvis.llm.secrets import SecretStore


@pytest.fixture
def conn():
    with connect(":memory:") as conn:
        migrate(conn)
        yield conn


@pytest.fixture
def secrets():
    store = SecretStore()
    store.set("study_coach_router_key", "synthetic-key")
    return store


ROUTE = CoachRoute("https://coach.example.test/v1", "study/model-a")
CONTEXT = dict(verified_minutes=12, due_reviews=4, recall_waiting=True)


def test_explicit_router_call_is_aggregate_only_and_not_persisted(conn, secrets):
    calls = []

    def mocked(request):
        calls.append(request)
        assert str(request.url) == "https://coach.example.test/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer synthetic-key"
        payload = json.loads(request.content)
        assert payload["model"] == "study/model-a"
        assert "tools" not in payload
        assert payload["max_tokens"] == 240
        assert json.loads(payload["messages"][1]["content"]) == {
            "question": "What should I study next?",
            "verified_minutes": 12,
            "due_reviews": 4,
            "recall_waiting": True,
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": "Finish recall."}}]})

    for _ in range(2):
        reply = ask_coach_router(
            conn,
            secrets,
            ROUTE,
            "next_block",
            approved=True,
            **CONTEXT,
            transport=httpx.MockTransport(mocked),
        )
        assert reply == "Finish recall."
    assert len(calls) == 2
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert conn.execute("select count(*) from llm_queue").fetchone()[0] == 0
    assert conn.execute("select count(*) from llm_usage").fetchone()[0] == 2


@pytest.mark.parametrize(
    "url",
    [
        "http://not-local.invalid/v1",
        "https://a.test@b.test/v1",
        "https://a.test/v1?x",
        "https://a.test/../v1",
        "https://a.test:65536/v1",
        "https://a.test/%2f/v1",
    ],
)
def test_untrusted_routes_refuse_before_transport(conn, secrets, url):
    with pytest.raises(ValueError):
        ask_coach_router(
            conn,
            secrets,
            CoachRoute(url, "m"),
            "next_block",
            approved=True,
            **CONTEXT,
            transport=httpx.MockTransport(lambda _: pytest.fail("unexpected outbound request")),
        )


def test_missing_consent_and_key_are_hard_stops(conn, secrets):
    transport = httpx.MockTransport(lambda _: pytest.fail("unexpected outbound request"))
    for approval, store in [(False, secrets), (True, SecretStore())]:
        with pytest.raises(PermissionError):
            ask_coach_router(
                conn, store, ROUTE, "next_block", approved=approval, **CONTEXT, transport=transport
            )


@pytest.mark.parametrize("failure", ["redirect", "overflow", "rate-limit"])
def test_failure_does_not_follow_redirect_replay_or_fallback(conn, secrets, failure):
    calls = []

    def mocked(request):
        calls.append(str(request.url))
        if failure == "redirect":
            return httpx.Response(307, headers={"Location": "https://other.test/v1"})
        if failure == "rate-limit":
            return httpx.Response(429)
        return httpx.Response(200, content=b"x" * 70_000)

    with pytest.raises(AllProvidersFailed):
        ask_coach_router(
            conn,
            secrets,
            ROUTE,
            "next_block",
            approved=True,
            **CONTEXT,
            transport=httpx.MockTransport(mocked),
        )
    assert calls == ["https://coach.example.test/v1/chat/completions"]
