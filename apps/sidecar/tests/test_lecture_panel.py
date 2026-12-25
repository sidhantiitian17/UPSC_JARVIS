from types import SimpleNamespace

from fastapi.testclient import TestClient

from jarvis.app import create_app


def client(tmp_path):
    c = TestClient(create_app("x" * 32, data_dir=tmp_path))
    c.headers["Authorization"] = "Bearer " + "x" * 32
    return c


def test_gate(tmp_path, monkeypatch):
    c = client(tmp_path)
    body = dict(channel="@study", playlist="", title="Polity", description="Indian Constitution")
    calls = []

    def ai(task, messages, **kwargs):
        calls.append(messages[-1].content)
        return SimpleNamespace(data={"relevant": len(calls) == 1})

    monkeypatch.setattr(c.app.state.jarvis, "study_llm", ai)
    assert c.post("/lectures/check", json=body).status_code == 403
    assert not calls
    for source in ["@study", "PL123"]:
        assert c.put("/lectures/sources", json=[source]).is_success
        assert c.get("/lectures/sources").json() == [source]
        assert c.post("/lectures/check", json={**body, "playlist": "PL123"}).json() == (source == "@study")
    assert "Indian Constitution" in calls[0]
