"""WU-P04-012: real SQLite-backed user drill receipts and phase deadlines."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "w" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
QPATH = "/pyq/questions/PRE-2024-GS1-777"


@pytest.fixture
def fixture(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        conn = app.state.jarvis.conn
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
            "status,updated_at) values ('PRE-2024-GS1-777','prelims',2024,'gs-paper-1',1,1,"
            "'Synthetic drill question.',?,?,?,'parsed','x')",
            (json.dumps(["One", "Two", "Three", "Four"]), "https://www.upsc.gov.in/sample.pdf", "d" * 64),
        )
        assert client.put(QPATH, json={"answer": "b"}).is_success
        assert client.post(f"{QPATH}/verify").is_success
        yield client, conn


def begin(client):
    r = client.post(f"{QPATH}/drill")
    assert r.is_success, r.text
    return r.json()


def sync(client, drill, *, early=False):
    r = client.post(f"/pyq/drill/{drill['drill_id']}/sync", json={"continue_to_notes": early})
    assert r.is_success, r.text
    return r.json()


def save(client, drill, note):
    return client.put(f"/pyq/drill/{drill['drill_id']}/note", json={"note": note})


def finish(client, drill, choice="a"):
    aid = drill["attempt"]["attempt_id"]
    r = client.post(f"/pyq/practice/{aid}/finish", json={"choice": choice})
    assert r.is_success, r.text
    return r.json()


def test_concurrent_starts_and_reopen_share_one_drill_and_existing_attempt(fixture):
    client, conn = fixture
    practice = client.post(f"{QPATH}/practice").json()
    reopened_app = create_app(
        TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {}
    )
    with TestClient(reopened_app, headers=H) as reopened, ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(begin, [client, reopened] * 4))
    first = responses[0]
    assert {r["drill_id"] for r in responses} == {first["drill_id"]}
    assert first["attempt"]["attempt_id"] == practice["attempt_id"]
    assert first["stage"] == "solve" and first["verdict"] is None
    assert first["stage_until"] == practice["expires_at"]
    assert "answer" not in first["attempt"] and first["note"] is None
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1
    assert conn.execute("select count(*) from pyq_practice_drill").fetchone()[0] == 1
    assert save(client, first, "Before notes.").status_code == 422
    assert (
        client.post(f"/pyq/drill/{first['drill_id']}/sync", json={"continue_to_notes": True}).status_code
        == 422
    )


def test_early_phase_transition_notes_retry_and_privacy(fixture):
    client, conn = fixture
    drill = begin(client)
    verdict = finish(client, drill)
    assert verdict["outcome"] == "incorrect"
    analysis = sync(client, drill)
    assert analysis["stage"] == "analysis" and analysis["verdict"] == verdict
    assert finish(client, drill, choice="b") == verdict
    assert save(client, drill, "Not yet.").status_code == 422
    assert datetime.fromisoformat(analysis["stage_until"]) <= datetime.fromisoformat(
        drill["attempt"]["expires_at"]
    ) + timedelta(minutes=5)
    notes = sync(client, drill, early=True)
    assert notes["stage"] == "notes"
    assert datetime.fromisoformat(notes["stage_until"]) <= datetime.fromisoformat(
        drill["attempt"]["started_at"]
    ) + timedelta(minutes=9)
    saved = save(client, drill, "My personal revision note.")
    assert saved.is_success
    out = saved.json()
    assert out["stage"] == "done" and out["note"] == "My personal revision note."
    assert save(client, drill, "My personal revision note.").json() == out
    assert save(client, drill, "Different draft").status_code == 422
    assert conn.execute("select count(*) from card").fetchone()[0] == 0

    assert client.delete("/privacy/study_history?confirm=yes").is_success
    assert client.post(f"/pyq/drill/{drill['drill_id']}/sync", json={}).status_code == 404
    assert conn.execute("select count(*) from pyq_practice_drill").fetchone()[0] == 0


@pytest.mark.parametrize(("elapsed", "stage"), [(3, "analysis"), (8, "notes"), (10, "done")])
def test_reopening_late_advances_to_original_time_budget_and_stays_unscored(fixture, elapsed, stage):
    client, conn = fixture
    drill = begin(client)
    base = datetime.now(UTC) - timedelta(minutes=elapsed, seconds=3)
    expiry = base + timedelta(minutes=2)
    conn.execute(
        "update pyq_practice_attempt set started_at=?, expires_at=? where id=?",
        (base.isoformat(), expiry.isoformat(), drill["attempt"]["attempt_id"]),
    )
    reopened_app = create_app(
        TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {}
    )
    with TestClient(reopened_app, headers=H) as reopened:
        reopened_drill = begin(reopened)
    assert reopened_drill["drill_id"] == drill["drill_id"]
    assert reopened_drill["stage"] == stage
    assert reopened_drill["verdict"]["outcome"] == "expired"
    assert reopened_drill["verdict"]["correct_choice"] is None
    expected = {"analysis": base + timedelta(minutes=7), "notes": base + timedelta(minutes=9), "done": None}
    actual = reopened_drill["stage_until"]
    assert (datetime.fromisoformat(actual) if actual else None) == expected[stage]
    if stage == "done":
        assert save(client, drill, "Too late").status_code == 422
        assert begin(client)["drill_id"] != drill["drill_id"]


def test_report_stops_pending_drill(fixture):
    client, _ = fixture
    begin(client)
    body = {"kind": "pyq", "target": QPATH.split("/")[-1]}
    assert client.post("/platform/reports", json=body).is_success
    assert client.post(f"{QPATH}/drill").is_error
