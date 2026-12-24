"""WU-P04-015: optional confidence with durable receipts and scoped calibration."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import connect, load_migrations, migrate
from tests.test_pyq_review_binding import q_url, seed, verify

TOKEN = "c" * 32
H = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def begin(client, qid, *, drill=False):
    url = q_url(qid) + ("/drill" if drill else "/practice")
    r = client.post(url)
    assert r.is_success, r.text
    body = r.json()
    return body["attempt"]["attempt_id"] if drill else body["attempt_id"]


def finish(client, aid, choice, confidence=None):
    r = client.post(f"/pyq/practice/{aid}/finish", json={"choice": choice, "confidence_pct": confidence})
    assert r.is_success, r.text
    return r.json()


def calibration(client):
    r = client.get("/pyq/practice/insights")
    assert r.is_success, r.text
    return r.json()["calibration"]


def test_confidence_is_optional_strict_and_cannot_be_changed_after_reveal(local):
    client, conn = local
    seed(conn, "record")
    verify(client, "record")
    aid = begin(client, "record", drill=True)
    url = f"/pyq/practice/{aid}/finish"
    assert client.post(url, json={"choice": "b", "confidence_pct": 72}).status_code == 422
    assert client.post(url, json={"choice": None, "confidence_pct": 75}).status_code == 422

    saved = finish(client, aid, "b", 75)
    assert saved["outcome"] == "correct" and saved["confidence_pct"] == 75
    assert finish(client, aid, "a", 25) == saved
    assert finish(client, begin(client, "record"), "a")["confidence_pct"] is None


def test_brier_and_first_missing_scope_keep_repeats_separate(local):
    client, conn = local
    for qid in ("q1", "q2", "q3", "missing"):
        seed(conn, qid)
        verify(client, qid)
    finish(client, begin(client, "q1"), "b", 75)
    finish(client, begin(client, "q2"), "a", 50)
    finish(client, begin(client, "q3"), "c", 25)
    finish(client, begin(client, "missing"), "b")
    finish(client, begin(client, "missing"), "a", 100)

    body = calibration(client)
    assert (body["first"]["eligible"], body["first"]["with_confidence"], body["first"]["missing"]) == (
        4,
        3,
        1,
    )
    assert body["first"]["brier"] == 0.125
    assert body["repeats"]["eligible"] == body["repeats"]["with_confidence"] == 1
    assert body["repeats"]["brier"] == 1.0
    bins = {b["confidence_pct"]: b for b in body["first"]["bins"]}
    assert bins[75]["observed_accuracy_pct"] == 100
    assert bins[25]["observed_accuracy_pct"] == 0 and bins[50]["observed_accuracy_pct"] == 0
    assert bins[100]["observed_accuracy_pct"] is None

    verify(client, "q1", "a")
    changed = calibration(client)
    assert changed["first"]["with_confidence"] == 2 and changed["first"]["brier"] != 0.125


def test_unscored_expired_and_stale_cannot_supply_calibration(local):
    client, conn = local
    seed(conn, "untested")
    seed(conn, "eligible")
    verify(client, "eligible")
    finish(client, begin(client, "untested"), "b", 90)
    late = begin(client, "eligible")
    conn.execute("update pyq_practice_attempt set expires_at='2000-01-01T00:00:00+00:00' where id=?", (late,))
    timed_out = finish(client, late, "b", 100)
    assert timed_out["outcome"] == "expired" and timed_out["confidence_pct"] is None
    stale = begin(client, "eligible")
    verify(client, "eligible", "a")
    out = finish(client, stale, "a", 90)
    assert out["outcome"] == "stale" and out["confidence_pct"] is None
    flat = calibration(client)
    assert flat["first"]["eligible"] == flat["repeats"]["eligible"] == 0
    assert flat["first"]["brier"] is None and flat["repeats"]["brier"] is None


def test_upgrade_leaves_legacy_missing_confidence_null():
    version = next(m.version for m in load_migrations() if m.name == "pyq_confidence")
    conn = connect()
    try:
        migrate(conn, version - 1)
        seed(conn, "legacy")
        conn.execute(
            "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at,outcome) "
            "values ('old','legacy','v0','{}','start','end','unscored')"
        )
        migrate(conn, version)
        row = conn.execute("select outcome,confidence_pct from pyq_practice_attempt").fetchone()
        assert tuple(row) == ("unscored", None)
    finally:
        conn.close()
