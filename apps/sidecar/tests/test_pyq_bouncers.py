"""WU-P04-007: explicitly marked, exact-revision Bouncers and honest skip practice."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_pyq_review_binding import q_url, seed

TOKEN = "b" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
QID = "PRE-2025-GS1-444"
QUESTION = q_url(QID)
MARK = f"{QUESTION}/bouncer"
PRACTICE = f"{MARK}/practice"


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        conn = app.state.jarvis.conn
        seed(conn, QID)
        yield client, conn


def verify(client):
    assert client.post(f"{QUESTION}/verify").is_success


def listing(client):
    r = client.get("/pyq/bouncers")
    assert r.is_success, r.text
    return r.json()


def test_marker_is_explicit_and_no_key_means_no_score(local):
    client, conn = local
    assert TestClient(client.app).get("/pyq/bouncers").status_code == 401
    assert listing(client) == []
    assert client.put(MARK).status_code == 422
    assert client.post(PRACTICE).status_code == 422
    verify(client)
    unmodified = client.get(QUESTION).json()
    for _ in range(2):
        assert client.put(MARK).json() == {"saved": True, "current": True}
    assert client.get(QUESTION).json() == unmodified
    rows = listing(client)
    assert len(rows) == 1 and rows[0]["question_id"] == QID
    assert not {"answer", "correct_choice", "options"} & rows[0].keys()
    chosen = client.post(PRACTICE).json()
    assert chosen["question_id"] == QID and "answer" not in chosen
    finish = client.post(f"/pyq/practice/{chosen['attempt_id']}/finish", json={"choice": "a"}).json()
    assert finish["outcome"] == "unscored" and finish["correct_choice"] is None
    fresh = client.post(PRACTICE).json()
    skip = client.post(f"/pyq/practice/{fresh['attempt_id']}/finish", json={"choice": None}).json()
    assert skip["outcome"] == "skipped" and conn.execute("select count(*) from card").fetchone()[0] == 0


def test_stale_label_needs_explicit_current_remark_and_does_not_replace_open_attempt(local):
    client, conn = local
    verify(client)
    assert client.put(MARK).is_success
    original = client.post(PRACTICE).json()
    edit = client.put(QUESTION, json={"stem": "Edited owner prompt."})
    assert edit.is_success
    assert listing(client)[0]["current"] is False
    assert client.post(PRACTICE).status_code == 422
    verify(client)
    assert client.post(PRACTICE).status_code == 422  # verifying the editor does not re-save the label
    assert client.put(MARK).json() == {"saved": True, "current": True}
    assert client.post(PRACTICE).status_code == 422  # finish the previous revision instead of resetting it
    stale = client.post(f"/pyq/practice/{original['attempt_id']}/finish", json={"choice": "a"})
    assert stale.json()["outcome"] == "stale"
    now = client.post(PRACTICE).json()
    assert now["attempt_id"] != original["attempt_id"] and now["stem"] == "Edited owner prompt."
    assert conn.execute("select count(*) from link where dst_type='pyq_bouncer'").fetchone()[0] == 1


def test_remove_marker_and_clear_history_keep_question_and_tag(local):
    client, conn = local
    verify(client)
    url = f"{QUESTION}/tags"
    assert client.post(url, json={"node_id": "gs2.polity"}).is_success
    assert client.put(MARK).is_success
    assert client.delete(MARK).json() == {"saved": False, "current": False}
    assert listing(client) == []
    assert client.put(MARK).is_success
    assert client.delete("/privacy/study_history?confirm=yes").is_success
    assert listing(client) == []
    assert client.get(QUESTION).is_success
    assert conn.execute("select count(*) from pyq_tag where status='accepted'").fetchone()[0] == 1
