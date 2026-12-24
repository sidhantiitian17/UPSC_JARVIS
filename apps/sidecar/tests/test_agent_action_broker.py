"""The local owner, not a paired agent, decides on one typed intention proposal."""

from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "t" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/study-agent/actions"
BODY = {"subject_id": "gs2.polity", "available_minutes": 90}


@pytest.fixture
def local(tmp_path, monkeypatch):
    clock = [datetime(2026, 12, 24, 12, 0).astimezone()]
    ticks = [100.0]
    monkeypatch.setattr("jarvis.brain.action_broker.current_time", lambda: clock[0], raising=False)
    monkeypatch.setattr("jarvis.brain.action_broker.monotonic", lambda: ticks[0], raising=False)
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: clock[0])
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=AUTH) as client:
        yield client, app.state.jarvis.conn, clock, ticks


def _ref(proposal):
    return {"nonce": proposal["nonce"], "digest": proposal["digest"]}


def _propose(client):
    r = client.post(BASE + "/propose/intention", json=BODY)
    assert r.status_code == 200, r.text
    return r.json()


def test_local_owner_review_exact_intention_and_one_time_confirm(local):
    client, db, _, _ = local
    before = db.total_changes
    proposal = _propose(client)
    assert proposal["action"]["available_minutes"] == 90
    assert proposal["action"]["target_date"] == "2026-12-25"
    assert proposal["subject_title"] == "Constitution and Polity"
    assert proposal["previous"] is None
    assert client.get(BASE + "/pending").json() == proposal
    assert db.total_changes == before
    assert client.post(BASE + "/propose/intention", json=BODY).status_code == 409
    for override in [{"nonce": "0" * 32}, {"digest": "0" * 64}, {"confirmed": False}, {"confirmed": 1}]:
        assert client.post(
            BASE + "/confirm", json={**_ref(proposal), "confirmed": True, **override}
        ).status_code in (409, 422)
    assert (
        client.post(
            BASE + "/confirm",
            headers={"Authorization": "Bearer " + "m" * 32},
            json={**_ref(proposal), "confirmed": True},
        ).status_code
        == 401
    )
    assert db.total_changes == before
    accepted = client.post(BASE + "/confirm", json={**_ref(proposal), "confirmed": True})
    assert accepted.is_success, accepted.text
    assert accepted.json()["tomorrow"]["available_minutes"] == 90
    assert client.get("/planner/status").json()["committed_today"] is None
    assert db.total_changes == before + 1
    assert client.get(BASE + "/pending").json() is None
    assert client.post(BASE + "/confirm", json={**_ref(proposal), "confirmed": True}).status_code == 409
    assert db.total_changes == before + 1


def test_cancellation_expiry_and_source_revision_refuse(local):
    client, db, clock, ticks = local
    first = _propose(client)
    before = db.total_changes
    assert client.post(BASE + "/cancel", json=_ref(first)).status_code == 200
    assert client.post(BASE + "/confirm", json={**_ref(first), "confirmed": True}).status_code == 409
    second = _propose(client)
    ticks[0] += 301
    assert client.get(BASE + "/pending").json() is None
    assert client.post(BASE + "/confirm", json={**_ref(second), "confirmed": True}).status_code == 409
    assert db.total_changes == before
    stale = _propose(client)
    assert client.put(
        "/planner/intention",
        json={
            **BODY,
            "target_date": stale["action"]["target_date"],
            "expected_revision": None,
            "available_minutes": 120,
        },
    ).is_success
    changed = db.total_changes
    assert client.post(BASE + "/confirm", json={**_ref(stale), "confirmed": True}).status_code == 409
    assert client.get("/planner/intention").json()["tomorrow"]["available_minutes"] == 120
    assert db.total_changes == changed
    day = _propose(client)
    clock[0] += timedelta(days=1)
    assert client.post(BASE + "/confirm", json={**_ref(day), "confirmed": True}).status_code == 409
    assert db.total_changes == changed


def test_malformed_and_subject_revision_change_refused(local):
    client, db, _, _ = local
    for changes in [
        {"available_minutes": True},
        {"available_minutes": 61},
        {"subject_id": "missing"},
        {"tool": "shell"},
    ]:
        assert client.post(BASE + "/propose/intention", json={**BODY, **changes}).status_code == 422
    p = _propose(client)
    db.execute("update syllabus_node set title='Renamed subject' where id=?", (BODY["subject_id"],))
    changed = db.total_changes
    assert client.post(BASE + "/confirm", json={**_ref(p), "confirmed": True}).status_code == 409
    assert db.total_changes == changed
    assert client.get(BASE + "/pending").json() is None
