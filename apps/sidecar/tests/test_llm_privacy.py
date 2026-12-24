"""Private LLM lane exercises only fakes/MockTransport, never a real provider."""

import json

import httpx
import pytest

from jarvis.llm.client import AllProvidersFailed, LLMClient
from jarvis.llm.providers import build_providers
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import ProviderError

from .test_llm import Fake, msgs, routing, usage
from .test_llm import conn as llm_conn

conn = llm_conn  # pytest fixture from the main gateway tests


def private_routing(url="http://127.0.0.1:11434/v1", *, adapter="openai_compat"):
    return routing(
        ("cloud", "cloud-model"),
        ("local", "local-model"),
        extra_providers={
            "local": {"type": adapter, "kind": "local", "base_url": url},
        },
    )


def test_private_completion_cannot_see_online_cache_or_persist_its_result(conn):
    cloud, local = Fake("cloud", ["public"]), Fake("local", ["private-one", "private-two"], kind="local")
    gateway = LLMClient(conn, private_routing(), {"cloud": cloud, "local": local})
    assert gateway.complete("t", msgs("synthetic passage")).text == "public"

    one = gateway.complete("t", msgs("synthetic passage"), local_only=True)
    two = gateway.complete("t", msgs("synthetic passage"), local_only=True)
    ordinary = gateway.complete("t", msgs("synthetic passage"))
    assert (one.text, two.text, ordinary.text) == ("private-one", "private-two", "public")
    assert not one.cache_hit and not two.cache_hit and ordinary.cache_hit
    assert len(cloud.calls) == 1 and len(local.calls) == 2
    rows = conn.execute("select response_json, hits from llm_cache").fetchall()
    assert len(rows) == 1 and rows[0]["hits"] == 1
    assert json.loads(rows[0]["response_json"])["text"] == "public"
    assert "synthetic passage" not in json.dumps(usage(conn))
    assert "private-one" not in json.dumps(usage(conn))


def test_fresh_private_completion_creates_no_saved_answer(conn):
    cloud = Fake("cloud", ["public"])
    local = Fake("local", ["private"], kind="local")
    gateway = LLMClient(conn, private_routing(), {"cloud": cloud, "local": local})
    assert gateway.complete("t", msgs("synthetic passage"), local_only=True).text == "private"
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert gateway.complete("t", msgs("synthetic passage")).text == "public"
    assert len(cloud.calls) == 1


def test_private_failure_never_falls_back_or_persists_a_queue_request(conn):
    cloud, local = Fake("cloud", ["public"]), Fake("local", [ProviderError("unavailable")], kind="local")
    gateway = LLMClient(conn, private_routing(), {"cloud": cloud, "local": local})
    with pytest.raises(AllProvidersFailed):
        gateway.complete("t", msgs("synthetic passage"), local_only=True, queue_on_failure=True)
    assert not cloud.calls and len(local.calls) == 1
    assert conn.execute("select count(*) from llm_queue").fetchone()[0] == 0
    assert usage(conn)[0]["status"] == "unavailable"


@pytest.mark.parametrize(
    ("url", "adapter"),
    [
        ("https://model.invalid/v1", "openai_compat"),
        ("http://localhost:11434/v1", "openai_compat"),
        ("http://127.1:11434/v1", "openai_compat"),
        ("http://0.0.0.0:11434/v1", "openai_compat"),
        ("http://127.0.0.1.model.invalid/v1", "openai_compat"),
        ("http://127.0.0.1@model.invalid/v1", "openai_compat"),
        ("http://user@127.0.0.1/v1", "openai_compat"),
        ("http://127.0.0.1:70000/v1", "openai_compat"),
        ("http://127.0.0.1/v1?relay=elsewhere", "openai_compat"),
        ("http://127.0.0.1/v1#fragment", "openai_compat"),
        ("http://127.0.0.1/v1\\other", "openai_compat"),
        ("file://127.0.0.1/v1", "openai_compat"),
        ("http://127.0.0.1:11434/v1", "gemini"),
    ],
)
def test_misclassified_local_config_is_not_eligible_for_private_requests(conn, url, adapter):
    local = Fake("local", ["private"], kind="local")
    cloud = Fake("cloud", ["online"])
    gateway = LLMClient(conn, private_routing(url, adapter=adapter), {"cloud": cloud, "local": local})
    with pytest.raises(AllProvidersFailed):
        gateway.complete("t", msgs(), local_only=True)
    assert not local.calls and not cloud.calls


def test_local_spec_cannot_promote_online_adapter(conn):
    cloud = Fake("local", ["online"], kind="recurring_free")
    gateway = LLMClient(conn, private_routing(), {"local": cloud})
    with pytest.raises(AllProvidersFailed):
        gateway.complete("t", msgs(), local_only=True)
    assert not cloud.calls


def test_local_builder_excludes_gateway_types_and_non_literal_hosts():
    secrets = SecretStore()
    secrets.set("available", "FAKE")
    cfg = routing(
        ("remote", "m"),
        ("bad-gemini", "m"),
        ("good-v4", "m"),
        ("good-v6", "m"),
        extra_providers={
            "remote": {"kind": "local", "base_url": "https://model.invalid/v1"},
            "bad-gemini": {"kind": "local", "type": "gemini", "api_key_secret": "available"},
            "good-v4": {"kind": "local", "base_url": "http://127.0.0.1:11434/v1"},
            "good-v6": {"kind": "local", "base_url": "http://[::1]:11434/v1"},
        },
    )
    assert set(build_providers(cfg, secrets)) == {"good-v4", "good-v6"}


@pytest.mark.parametrize("status", [301, 302, 307, 308])
def test_local_builder_ignores_proxy_environment_and_never_follows_redirects(conn, monkeypatch, status):
    from jarvis.llm import providers

    monkeypatch.setenv("HTTP_PROXY", "http://proxy.invalid:8080")
    monkeypatch.setenv("ALL_PROXY", "http://proxy.invalid:8080")
    monkeypatch.delenv("NO_PROXY", raising=False)
    seen = []
    client_params = []

    def fixture(request):
        seen.append(str(request.url))
        if request.url.host == "127.0.0.1":
            return httpx.Response(status, headers={"Location": "https://should-never-reach.invalid/model"})
        return httpx.Response(200, json={"choices": [{"message": {"content": "wrong endpoint"}}]})

    constructor = httpx.Client
    ordinary_transport = constructor(transport=httpx.MockTransport(fixture), follow_redirects=True)

    def offline_constructor(**kwargs):
        client_params.append(kwargs.copy())
        return constructor(transport=httpx.MockTransport(fixture), **kwargs)

    monkeypatch.setattr(providers.httpx, "Client", offline_constructor)
    cfg = private_routing()
    all_providers = build_providers(cfg, SecretStore(), client=ordinary_transport)
    with pytest.raises(AllProvidersFailed):
        LLMClient(conn, cfg, all_providers).complete("t", msgs(), local_only=True)
    assert seen == ["http://127.0.0.1:11434/v1/chat/completions"]
    assert client_params == [{"trust_env": False, "follow_redirects": False}]
