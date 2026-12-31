import json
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


def test_log_and_note(tmp_path):
    c = client(tmp_path)
    conn = c.app.state.jarvis.conn
    conn.execute("insert into syllabus_node (id,title,kind) values ('test','Rights','topic')")
    conn.execute("insert or replace into setting values ('vault_path',?)", (json.dumps(str(tmp_path)),))
    url = "/lectures/fixture0001"
    assert c.post(url, json={"node": "bad"}).status_code == 422
    assert c.post(url, json={"node": "test", "seconds": 3}).is_success
    assert c.post(url, json={"seconds": 2}).is_success
    assert c.get(url).json() == {"node": "test", "seconds": 5}
    assert c.post(url + "/note", json={"at": 73, "text": "Rights"}).is_success
    note = next(tmp_path.rglob("*.md")).read_text()
    assert "Rights" in note and "fixture0001&t=73s" in note


def test_question(tmp_path, monkeypatch):
    c = client(tmp_path)

    def ai(task, messages, **kwargs):
        assert "article 14" in messages[-1].content
        return SimpleNamespace(text="Equality")

    monkeypatch.setattr(c.app.state.jarvis, "study_llm", ai)
    assert c.post("/lectures/ask", json={"question": "What?", "context": "article 14"}).json() == "Equality"


def test_lecture_privacy_and_restore(tmp_path):
    import sqlite3
    from contextlib import closing

    from jarvis.db.migrate import connect, migrate
    from jarvis.privacy import service
    from jarvis.study_backup import create_backup, restore_backup

    live, archive, restored = tmp_path / "live.db", tmp_path / "study.zip", tmp_path / "restored.db"
    with closing(connect(live)) as conn:
        migrate(conn)
        conn.execute("insert into syllabus_node (id,title,kind) values ('test','Rights','topic')")
        conn.execute("insert into lecture_watch values ('fixture0001','test',42)")
        conn.execute("insert into setting values ('lecture_sources','[]')")
        create_backup(live, archive)
        service.delete_category(conn, "study_history")
        assert conn.execute("select count(*) from lecture_watch").fetchone()[0] == 0
    restore_backup(archive, restored)
    with closing(sqlite3.connect(restored)) as copy:
        assert copy.execute("select node, seconds from lecture_watch").fetchone() == ("test", 42)
        assert not copy.execute("select 1 from setting where key='lecture_sources'").fetchone()


def test_gate_handle_case_does_not_matter(tmp_path, monkeypatch):
    c = client(tmp_path)
    monkeypatch.setattr(
        c.app.state.jarvis, "study_llm", lambda *a, **k: SimpleNamespace(data={"relevant": True})
    )
    assert c.put("/lectures/sources", json=["@drishtiiasvideos"]).is_success
    body = dict(channel="@DrishtiIASvideos", playlist="", title="Polity", description="Rights")
    assert c.post("/lectures/check", json=body).json() is True
