"""WU-P01-011: configured online providers cannot receive study content."""

import shutil

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.types import ProviderResult
from tests.local_routing import explicit_local_routing

from .test_gate import TOKEN, FakeLLM, H, finished_session
from .test_pyq_tags import FIXTURE, Q3


class OnlineModel(FakeLLM):
    name, kind = "omniroute", "recurring_free"

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        if messages[-1].content.startswith("ping "):
            self.calls.append(messages)
            return ProviderResult("pong", 1, 1, model)
        return super().complete(messages, model=model, json_schema=json_schema, timeout=timeout)


def configured(tmp_path, local=None):
    online = OnlineModel()

    def build(_routing, secrets):
        providers = {online.name: online} if secrets.has("omniroute_key") else {}
        if local:
            providers[local.name] = local
        return providers

    app = create_app(
        TOKEN,
        data_dir=tmp_path / "d",
        provider_builder=build,
        routing_path=explicit_local_routing(tmp_path) if local else None,
    )
    client = TestClient(app)
    assert client.put("/secrets/omniroute_key", headers=H, json={"value": "synthetic-key"}).status_code == 200
    assert online.calls == []
    return client, online


def test_bookmark_tagging_and_gate_stay_offline_with_cloud_key_configured(tmp_path):
    client, online = configured(tmp_path)
    session, _ = finished_session(client, tmp_path)
    assert online.calls == []  # POST /end runs auto-tagging before quiz generation
    gate = client.post(f"/sessions/{session}/gate", headers=H)
    assert gate.status_code == 200
    assert gate.json()["fallback_used"] and gate.json()["questions"]
    assert {q["source"] for q in gate.json()["questions"]} == {"fallback"}
    assert online.calls == []
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert conn.execute("select count(*) from llm_queue").fetchone()[0] == 0

    assert client.post("/llm/test").status_code == 401
    assert online.calls == []
    ping = client.post("/llm/test", headers=H)
    assert ping.json() == {
        "ok": True,
        "provider": "omniroute",
        "model": "auto",
        "text": "pong",
        "error": None,
    }
    assert len(online.calls) == 1
    sent = online.calls[0]
    assert len(sent) == 2 and sent[1].content.startswith("ping ")
    assert all("Passage:" not in msg.content and "STUDENT:" not in msg.content for msg in sent)


def test_local_model_still_tags_but_neither_model_grades_recall(tmp_path):
    local = FakeLLM()
    client, online = configured(tmp_path, local)
    session, _ = finished_session(client, tmp_path)
    gate = client.post(f"/sessions/{session}/gate", headers=H)
    assert gate.status_code == 200
    assert gate.json()["fallback_used"] and gate.json()["questions"]
    assert {q["source"] for q in gate.json()["questions"]} == {"fallback"}
    assert not online.calls and len(local.calls) == 1
    assert "Candidates:" in local.calls[0][-1].content
    assert all("Write exactly" not in call[-1].content for call in local.calls)
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert conn.execute("select count(*) from llm_queue").fetchone()[0] == 0


def test_pyq_tags_use_local_keywords_only_when_cloud_is_configured(tmp_path):
    client, online = configured(tmp_path)
    root = tmp_path / "md"
    shutil.copytree(FIXTURE, root)
    assert client.post("/pyq/import", headers=H, json={"root": str(root)}).status_code == 200
    patch = client.put(
        f"/pyq/questions/{Q3}",
        headers=H,
        json={"stem": "Which Article of the Constitution guarantees equality?"},
    )
    assert patch.status_code == 200
    tags = client.post(f"/pyq/questions/{Q3}/suggest-tags", headers=H)
    assert tags.status_code == 200
    assert any(t["source"] == "keyword" for t in tags.json())
    assert not online.calls
