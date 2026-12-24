from contextlib import closing
from pathlib import Path

from jarvis.db.migrate import connect, migrate
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import get_question
from jarvis.study_backup import create_backup, restore_backup
from tests.test_pyq_practice import QUESTION, H, local, record_owner_key  # noqa: F401

BASE = "/pyq/notebook"


def test_answer_free_current_and_stale_notebook(local, tmp_path):  # noqa: F811
    client, conn = local
    record_owner_key(client)
    qid = QUESTION.rsplit("/", 1)[1]
    url = f"{BASE}/{qid}"
    assert client.get(url).status_code == 401
    initial = client.get(url, headers=H).json()
    assert {"answer", "answer_source", "raw_text", "secret"}.isdisjoint(initial)
    assert initial["revision"] != question_revision(get_question(conn, qid))
    assert initial["source_url"]
    payload = {"revision": initial["revision"], "token": None, "note": "Private synthetic note"}
    assert client.put(url, headers=H, json={**payload, "note": "x" * 1001}).status_code == 422
    result = client.put(url, headers=H, json=payload)
    assert result.status_code == 200, result.text
    saved = result.json()["entry"]
    assert saved["note"] == payload["note"]
    assert client.put(url, headers=H, json=payload).status_code == 409
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    archive, restored = tmp_path / "backup.zip", tmp_path / "restored.db"
    create_backup(tmp_path / "data" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert copy.execute("select note from pyq_notebook").fetchone()[0] == payload["note"]
        assert (
            copy.execute("select secret from pyq_notebook_revision_key").fetchone()[0]
            == (conn.execute("select secret from pyq_notebook_revision_key").fetchone()[0])
        )
    assert client.put(QUESTION, headers=H, json={"options": ["x", "y", "z", "w"]}).is_success
    stale = client.get(BASE, headers=H).json()[0]
    assert stale["stale"] and stale["note"] is None
    assert client.get(url, headers=H, params={"revision": saved["revision"]}).status_code == 409
    assert client.put(url, headers=H, json={**payload, "token": saved["token"]}).status_code == 409
    deletion = f"{url}/{saved['revision']}"
    assert client.delete(deletion, headers=H, params={"token": "bad"}).status_code == 422
    assert client.delete(deletion, headers=H, params={"token": saved["token"]}).status_code == 200
    assert client.get(QUESTION, headers=H).is_success
    assert client.get(BASE, headers=H).json() == []
    fresh = client.get(url, headers=H).json()
    assert client.put(url, headers=H, json={**payload, "revision": fresh["revision"]}).is_success
    conn.execute("delete from pyq where id=?", (qid,))
    missing = client.get(BASE, headers=H).json()[0]
    assert missing["stale"] and missing["note"] is None
    assert client.delete("/privacy/study_history?confirm=yes", headers=H).is_success
    assert client.get(BASE, headers=H).json() == []


def test_schema20_upgrade_preserves_history(tmp_path: Path):
    with closing(connect(tmp_path / "old.db")) as conn:
        assert migrate(conn, 20) == 20
        conn.execute("insert into setting(key,value_json) values('fixture','legacy')")
        assert migrate(conn, 21) == 21
        assert conn.execute("select value_json from setting where key='fixture'").fetchone()[0] == "legacy"
        assert conn.execute("select count(*) from pyq_notebook").fetchone()[0] == 0
        assert migrate(conn, 20) == 20
