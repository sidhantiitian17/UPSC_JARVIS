"""WU-P01-014: authenticated profile overrides, explicit trust, synthetic ping."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.types import ProviderResult
from tests.test_gate import TOKEN, H, finished_session

SETUP = "/settings/local-model"
PING = "/llm/test-local"
BASE = "http://127.0.0.1:11434/v1"
TAG = "invented-model:1b"


class Model:
    kind = "local"

    def __init__(self, name, endpoint, calls):
        self.name, self.endpoint, self.calls = name, endpoint, calls

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append((self.name, self.endpoint, model, [m.content for m in messages]))
        return ProviderResult(
            "pong" if not json_schema else json.dumps({"node_ids": ["gs2.polity"]}), 1, 1, model
        )


def client_at(data_dir, calls):
    def builder(routing, _secrets):
        return {
            name: Model(name, spec.base_url, calls)
            for name, spec in routing.providers.items()
            if spec.is_enabled and spec.kind == "local"
        }

    return TestClient(create_app(TOKEN, data_dir=data_dir, provider_builder=builder))


def read(c):
    r = c.get(SETUP, headers=H)
    assert r.status_code == 200
    return r.json()


def save(c, previous, *, endpoint=BASE, model=TAG, study_enabled=False):
    return c.put(
        SETUP,
        headers=H,
        json={
            "revision": previous["revision"],
            "endpoint": endpoint,
            "model": model,
            "study_enabled": study_enabled,
        },
    )


def test_setup_is_off_and_never_implicit_calls(tmp_path):
    calls = []
    c = client_at(tmp_path / "study", calls)
    initial = read(c)
    assert not initial["study_enabled"]
    assert c.post(PING, headers=H, json={"revision": initial["revision"]}).status_code == 409
    sid, _ = finished_session(c, tmp_path, name="first")
    assert c.post(f"/sessions/{sid}/gate", headers=H).status_code == 200 and calls == []
    changed = save(c, initial)
    assert changed.status_code == 200 and not changed.json()["study_enabled"] and calls == []
    # Stale writes and enable+target-switch are refused; no old approval leaks into the changed model.
    assert save(c, initial).status_code == 409
    assert save(c, changed.json(), model="changed", study_enabled=True).status_code == 409
    active = save(c, changed.json(), study_enabled=True)
    assert active.status_code == 200 and active.json()["study_enabled"] and calls == []
    # Restart sees consent; a model edit drops it. Any synthetic test is explicit and exactly scoped.
    restarted = client_at(tmp_path / "study", calls)
    assert read(restarted) == active.json()
    p = restarted.post(PING, headers=H, json={"revision": active.json()["revision"]})
    assert p.status_code == 200 and p.json()["ok"]
    assert len(calls) == 1 and calls[0][1:3] == (BASE, TAG)
    assert all("Passage" not in s and "Candidates" not in s for s in calls[0][-1])
    new = save(restarted, active.json(), endpoint="http://[::1]:9390/v1", model="model-2")
    assert new.status_code == 200 and not new.json()["study_enabled"]
    assert restarted.post(PING, headers=H, json={"revision": active.json()["revision"]}).status_code == 409
    assert len(calls) == 1


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost:11434/v1",
        "https://outside.invalid/v1",
        "http://127.0.0.1:1@outside.invalid/v1",
        "http://127.0.0.1:65536/v1",
        "http://127.0.0.1/v1?secret=x",
        "http://127.0.0.1/../v1",
    ],
)
def test_remote_malformed_targets_rejected(tmp_path, url):
    calls = []
    c = client_at(tmp_path / "study", calls)
    assert save(c, read(c), endpoint=url).status_code == 422
    assert not calls


def test_new_setup_routes_authenticate(tmp_path):
    c = client_at(tmp_path / "study", [])
    assert c.get(SETUP).status_code == 401
    assert c.put(SETUP, json={}).status_code == 401
    assert c.post(PING, json={}).status_code == 401


def test_enabled_tagging_uses_only_saved_model_and_restarts_disabled_after_edit(tmp_path):
    calls = []
    c = client_at(tmp_path / "study", calls)
    first = save(c, read(c)).json()
    enabled = save(c, first, study_enabled=True).json()
    sid, _ = finished_session(c, tmp_path, name="enabled")
    assert c.post(f"/sessions/{sid}/gate", headers=H).status_code == 200
    assert len(calls) == 1 and calls[0][1:3] == (BASE, TAG)
    assert "Candidates:" in calls[0][-1][-1]
    assert c.app.state.jarvis.conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert c.app.state.jarvis.conn.execute("select count(*) from llm_queue").fetchone()[0] == 0
    assert save(c, enabled, model="new-model").status_code == 200
    assert not read(c)["study_enabled"]


def test_corrupt_consent_cannot_enable_and_backup_excludes_setup(tmp_path):
    from jarvis.study_backup import create_backup, restore_backup

    c = client_at(tmp_path / "study", [])
    saved = save(c, read(c)).json()
    assert save(c, saved, study_enabled=True).status_code == 200
    archive = tmp_path / "backup.zip"
    create_backup(tmp_path / "study" / "jarvis.db", archive)
    destination = tmp_path / "restored"
    destination.mkdir()
    restore_backup(archive, destination / "jarvis.db")
    restored = client_at(destination, [])
    assert not read(restored)["saved"] and not read(restored)["study_enabled"]
    c.app.state.jarvis.conn.execute("update setting set value_json='{}' where key='local_model_setup'")
    reopened = client_at(tmp_path / "study", [])
    assert read(reopened)["needs_repair"] and not read(reopened)["study_enabled"]
    assert not any(
        p.kind == "local" and p.is_enabled for p in reopened.app.state.jarvis.routing.providers.values()
    )


def test_new_local_ping_transport_refuses_redirects_without_cloud_or_proxy(tmp_path, monkeypatch):
    import httpx

    from jarvis.llm import providers

    monkeypatch.setenv("HTTP_PROXY", "http://proxy.invalid:8080")
    constructor = httpx.Client
    seen = []
    params = []

    def respond(request):
        seen.append(str(request.url))
        assert json.loads(request.content)["model"] == TAG
        assert "ping " in json.loads(request.content)["messages"][-1]["content"]
        return httpx.Response(307, headers={"Location": "https://foreign.invalid/v1"})

    def make_transport(**kwargs):
        params.append(kwargs.copy())
        return constructor(transport=httpx.MockTransport(respond), **kwargs)

    app = create_app(TOKEN, data_dir=tmp_path / "study")
    c = TestClient(app)
    initial = save(c, read(c)).json()
    monkeypatch.setattr(providers.httpx, "Client", make_transport)
    result = c.post(PING, headers=H, json={"revision": initial["revision"]})
    assert result.status_code == 200 and not result.json()["ok"]
    assert seen == [BASE + "/chat/completions"]
    assert params == [{"trust_env": False, "follow_redirects": False}]


def test_manual_routing_is_explicit_until_managed_override(tmp_path):
    from tests.local_routing import explicit_local_routing

    c = TestClient(
        create_app(
            TOKEN,
            data_dir=tmp_path / "study",
            provider_builder=lambda *_: {},
            routing_path=explicit_local_routing(tmp_path),
        )
    )
    assert read(c)["manual_local_active"]
    assert c.app.state.jarvis.routing.providers["ollama"].is_enabled
    assert save(c, read(c)).status_code == 200
    assert not read(c)["manual_local_active"]
    assert not c.app.state.jarvis.routing.providers["ollama"].is_enabled


def test_two_open_profiles_reject_stale_setting_and_observe_revocation(tmp_path):
    calls = []
    first = client_at(tmp_path / "study", calls)
    saved = save(first, read(first)).json()
    enabled = save(first, saved, study_enabled=True).json()
    other = client_at(tmp_path / "study", calls)
    disabled = save(other, enabled).json()
    assert not disabled["study_enabled"]
    assert save(first, enabled, study_enabled=True).status_code == 409
    assert first.post(PING, headers=H, json={"revision": enabled["revision"]}).status_code == 409
    assert read(first) == disabled
    sid, _ = finished_session(first, tmp_path, name="revoked")
    assert first.post(f"/sessions/{sid}/gate", headers=H).status_code == 200
    assert calls == []


@pytest.mark.parametrize("tag", ["gpt-oss:120b-cloud", "kimi-k2:cloud", "Glm-4.6:Cloud"])
def test_a_hosted_ollama_model_is_not_a_model_on_this_computer(tmp_path, tag):
    """Ollama answers a `:cloud` or `-cloud` tag from its own servers, through the same local address."""
    c = client_at(tmp_path, [])
    assert save(c, read(c), model=tag).status_code == 422
    assert read(c)["model"] != tag


def test_a_model_merely_named_cloud_is_still_local(tmp_path):
    c = client_at(tmp_path, [])
    assert save(c, read(c), model="cloud-notes:7b").status_code == 200
