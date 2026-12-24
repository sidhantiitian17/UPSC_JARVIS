"""Use a real sidecar app and survive a second connection; no corpus or live model."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

AUTH = {"Authorization": "Bearer " + "n" * 32}
URL = "/mains/questions"
BANK_TEXT = "Synthetic question: explain the trade-offs in a fictional council policy."
ITEM = {
    "prompt": BANK_TEXT,
    "topic": "  Local   Governance ",
    "marks": 15,
    "provenance": "manual-authored",
    "attribution": "",
    "allow_private_use": False,
}


def make_client(tmp_path):
    return TestClient(create_app("n" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}), headers=AUTH)


@pytest.fixture
def client(tmp_path):
    with make_client(tmp_path) as active:
        yield active


def create(client, **overrides):
    response = client.post(URL, json={**ITEM, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def test_manual_question_requires_permission_for_supplied_text_and_normalizes_topic(client):
    assert client.get(URL, headers={"Authorization": ""}).status_code == 401
    assert client.get(URL).json()["items"] == []
    supplied = {**ITEM, "provenance": "manual-supplied"}
    assert client.post(URL, json=supplied).status_code == 422
    assert client.post(URL, json={**ITEM, "provenance": "official"}).status_code == 422
    assert client.post(URL, json={**ITEM, "prompt": " "}).status_code == 422
    assert client.post(URL, json={**ITEM, "allow_private_use": "true"}).status_code == 422
    authored = create(client)
    assert authored["topic"] == "Local Governance"
    assert authored["revision"] == 0
    assert authored["provenance"] == "manual-authored"
    assert "allow_private_use" not in authored
    supplied = create(client, provenance="manual-supplied", allow_private_use=True, attribution="Own notes")
    assert supplied["provenance"] == "manual-supplied"
    assert supplied["attribution"] == "Own notes"


def test_topic_filter_and_cursor_never_skip_or_repeat_entries(client):
    first = create(client, topic="Governance", marks=10)
    second = create(client, topic="governance")
    create(client, topic="Economy")
    page = client.get(URL, params={"topic": " GOVERNANCE ", "limit": 1}).json()
    assert [item["id"] for item in page["items"]] == [second["id"]]
    assert page["next_before_id"] == second["id"]
    page = client.get(
        URL, params={"topic": "governance", "limit": 1, "before_id": page["next_before_id"]}
    ).json()
    assert [item["id"] for item in page["items"]] == [first["id"]]
    assert page["next_before_id"] is None


def test_stale_update_delete_and_practice_refuse_without_partial_writes(client):
    item = create(client)
    endpoint = f"{URL}/{item['id']}"
    edited = client.put(endpoint, json={**ITEM, "marks": 10, "topic": "Ethics", "revision": 0})
    assert edited.status_code == 200 and edited.json()["revision"] == 1
    assert client.put(endpoint, json={**ITEM, "revision": 0}).status_code == 409
    assert client.delete(endpoint, params={"confirm": "yes", "revision": 0}).status_code == 409
    assert client.delete(endpoint, params={"revision": 1}).status_code == 400
    assert client.post(f"{endpoint}/practice", json={"revision": 0}).status_code == 409
    assert client.get("/mains/attempts/active").json() is None
    assert client.get(endpoint).json() == edited.json()


def test_timed_attempt_keeps_exact_question_snapshot_after_editing_or_removal(client):
    item = create(
        client, provenance="manual-supplied", allow_private_use=True, attribution="Private reference"
    )
    endpoint = f"{URL}/{item['id']}"
    launch = client.post(f"{endpoint}/practice", json={"revision": 0})
    assert launch.status_code == 201, launch.text
    attempt = launch.json()
    assert attempt["deadline_ms"] - attempt["started_ms"] == 660_000
    assert attempt["target_words"] == 250
    assert attempt["prompt"] == BANK_TEXT
    assert attempt["source"] == "question-bank"
    assert attempt["bank_source"] == {
        "question_id": item["id"],
        "question_revision": 0,
        "topic": item["topic"],
        "provenance": "manual-supplied",
    }
    assert client.post(f"{endpoint}/practice", json={"revision": 0}).status_code == 409
    assert (
        client.put(endpoint, json={**ITEM, "revision": 0, "prompt": "Synthetic second version."}).status_code
        == 200
    )
    assert client.delete(endpoint, params={"confirm": "yes", "revision": 1}).status_code == 204
    assert client.get(endpoint).status_code == 404
    assert client.get("/mains/attempts/active").json() == attempt


def test_confirmed_privacy_bank_delete_preserves_attempt_copy_and_rubric_after_restart(tmp_path):
    with make_client(tmp_path) as client:
        rubric = client.get("/mains/rubric").json()
        item = create(client)
        attempt = client.post(f"{URL}/{item['id']}/practice", json={"revision": 0}).json()
        summary = client.get("/privacy/summary")
        assert BANK_TEXT not in summary.text
        counts = {entry["id"]: entry["count"] for entry in summary.json()["categories"]}
        assert counts["mains_questions"] == counts["mains_practice"] == 1
        assert client.delete("/privacy/mains_questions").status_code == 422
        assert (
            client.delete("/privacy/mains_questions?confirm=yes", headers={"Authorization": ""}).status_code
            == 401
        )
        assert client.delete("/privacy/mains_questions?confirm=yes").status_code == 200
    with make_client(tmp_path) as client:
        assert client.get(URL).json()["items"] == []
        assert client.get("/mains/attempts/active").json() == attempt
        assert client.get("/mains/rubric").json() == rubric


def test_bank_migration_downgrade_preserves_existing_manual_attempt(tmp_path):
    from jarvis.db.migrate import current_version, load_migrations, migrate

    with make_client(tmp_path) as client:
        state = client.app.state.jarvis
        before = current_version(state.conn)
        response = client.post("/mains/attempts", json={"prompt": "Existing manual draft.", "marks": 10})
        assert response.status_code == 201
        original = response.json()
        item = create(client)
        assert item["id"] > 0
        bank_version = next(m.version for m in load_migrations() if m.name == "mains_question_bank")
        assert migrate(state.conn, bank_version - 1) == bank_version - 1
        assert state.conn.execute("select count(*) from mains_attempt").fetchone()[0] == 1
        assert migrate(state.conn, before) == before
        assert client.get("/mains/attempts/active").json() == original
        assert client.get(URL).json()["items"] == []


def test_attempt_write_failure_rolls_back_without_mutating_the_question(client):
    import sqlite3

    from jarvis.mains.question_bank import practise_question

    item = create(client)
    state = client.app.state.jarvis
    state.conn.execute(
        """create trigger abort_bank_attempt after insert on mains_attempt
        when new.bank_source_json is not null
        begin select raise(abort, 'synthetic write failure'); end"""
    )
    with pytest.raises(sqlite3.IntegrityError, match="synthetic write failure"):
        practise_question(state.conn, item["id"], item["revision"])
    assert not state.conn.in_transaction
    assert client.get("/mains/attempts/active").json() is None
    assert client.get(f"{URL}/{item['id']}").json() == item
