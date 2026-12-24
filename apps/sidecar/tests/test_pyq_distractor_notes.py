from contextlib import closing

from jarvis.db.migrate import connect
from jarvis.study_backup import create_backup, restore_backup
from tests.test_pyq_practice import (
    QUESTION,
    H,
    attempt_url,
    finish,
    local,  # noqa: F401, F811
    record_owner_key,
    start,
)


def test_after_selection_notes_are_private_revision_bound_and_cas(local, tmp_path):  # noqa: F811
    client, conn = local
    record_owner_key(client)
    attempt = start(client)
    url = attempt_url(attempt) + "/distractors"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=H).status_code == 422
    finish(client, attempt, "a")
    initial = client.get(url, headers=H)
    assert initial.status_code == 200, initial.text
    draft = initial.json()
    assert draft["version"] == 0
    assert [r["choice"] for r in draft["options"]] == ["a", "c", "d"]
    notes = {"a": "My synthetic explanation"}
    payload = {"notes": notes, "version": 0, "revision": draft["revision"], "confirmed": True}
    assert client.put(url, headers=H, json={**payload, "confirmed": False}).status_code == 422
    assert client.put(url, headers=H, json={**payload, "notes": {"b": "wrong key"}}).status_code == 422
    stored = client.put(url, headers=H, json=payload)
    assert stored.status_code == 200, stored.text
    assert stored.json()["version"] == 1
    assert stored.json()["options"][0]["note"] == notes["a"]
    assert client.put(url, headers=H, json=payload).status_code == 409
    next_attempt = start(client)
    next_url = attempt_url(next_attempt) + "/distractors"
    assert client.get(next_url, headers=H).status_code == 422
    finish(client, next_attempt, "c")
    assert client.get(next_url, headers=H).json() == stored.json()
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    archive, restored = tmp_path / "backup.zip", tmp_path / "restored.db"
    create_backup(tmp_path / "data" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert (
            copy.execute("select notes_json from pyq_distractor_notes").fetchone()[0]
            == '{"a": "My synthetic explanation"}'
        )
    assert client.put(QUESTION, headers=H, json={"options": ["x", "y", "z", "w"]}).is_success
    assert client.get(url, headers=H).status_code == 422
    assert client.put(url, headers=H, json={**payload, "version": 1}).status_code == 422
    assert client.delete("/privacy/study_history?confirm=yes", headers=H).status_code == 200
    assert conn.execute("select count(*) from pyq_distractor_notes").fetchone()[0] == 0
