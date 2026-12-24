from datetime import UTC, datetime, timedelta

import pytest

from jarvis.brain.proactive_provider import (
    Consent,
    can_dispatch,
    claim_dispatch,
    configure,
    load,
    reserve,
    settle,
)
from jarvis.db.migrate import connect, migrate

NOW = datetime(2026, 12, 24, 12, tzinfo=UTC)


@pytest.fixture
def conn():
    c = connect()
    migrate(c)
    yield c
    c.close()


def test_default_disabled_unavailable_and_one_daily_attempt(conn):
    assert reserve(conn, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True) is None
    enabled = configure(
        conn, Consent(expected_revision=None, provider="antigravity", enabled=True, confirmed=True)
    )
    assert reserve(conn, NOW, worker_provider="antigravity", worker_ready=False, process_alive=True) is None
    assert reserve(conn, NOW, worker_provider="freellmapi", worker_ready=True, process_alive=True) is None
    reserved = reserve(conn, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True)
    assert reserved and reserved.consent_revision == enabled.revision
    assert set(reserved.facts.model_dump()) == {
        "ended_sessions",
        "source_checked_gate_passes",
        "review_ratings",
        "scored_pyq_attempts",
        "mains_submissions",
        "plan_committed",
    }
    assert can_dispatch(
        conn, reserved, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True
    )
    assert reserve(conn, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True) is None
    assert claim_dispatch(
        conn, reserved, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True
    )
    assert not claim_dispatch(
        conn, reserved, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True
    )
    assert settle(conn, reserved, NOW, "failed") == "failed"
    assert settle(conn, reserved, NOW, "delivered") == "discarded"
    assert reserve(conn, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True) is None
    assert load(conn).last_result == "failed"


def test_revoke_drops_result_no_switch_or_retry(conn):
    first = configure(
        conn, Consent(expected_revision=None, provider="antigravity", enabled=True, confirmed=True)
    )
    reserved = reserve(conn, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True)
    configure(
        conn, Consent(expected_revision=first.revision, provider="freellmapi", enabled=True, confirmed=True)
    )
    assert not can_dispatch(
        conn, reserved, NOW, worker_provider="antigravity", worker_ready=True, process_alive=True
    )
    assert settle(conn, reserved, NOW, "delivered") == "discarded"
    assert reserve(conn, NOW, worker_provider="freellmapi", worker_ready=True, process_alive=True) is None
    assert (
        reserve(
            conn, NOW - timedelta(days=1), worker_provider="freellmapi", worker_ready=True, process_alive=True
        )
        is None
    )


def test_consent_api_does_not_expose_worker_or_reservation(tmp_path):
    from fastapi.testclient import TestClient

    from jarvis.app import create_app

    token = "t" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    path = "/study-agent/proactive/consent"
    headers = {"Authorization": f"Bearer {token}"}
    assert c.get(path).status_code == 401
    info = c.get(path, headers=headers).json()
    assert info["enabled"] is False and info["worker_connected"] is False
    body = {"expected_revision": None, "provider": "antigravity", "enabled": True, "confirmed": False}
    assert c.put(path, headers=headers, json=body).status_code == 409
    body["confirmed"] = True
    saved = c.put(path, headers=headers, json=body).json()
    assert saved["enabled"] is True and saved["worker_connected"] is False
    assert "attempt_id" not in saved
    assert c.post("/study-agent/proactive/reserve", headers=headers, json={}).status_code == 404


def test_forged_payload_cannot_dispatch_and_delivery_is_once(conn):
    configure(conn, Consent(expected_revision=None, provider="antigravity", enabled=True, confirmed=True))
    scope = {"worker_provider": "antigravity", "worker_ready": True, "process_alive": True}
    assert reserve(conn, NOW, **{**scope, "process_alive": False}) is None
    item = reserve(conn, NOW, **scope)
    forged = item.model_copy(update={"facts": item.facts.model_copy(update={"ended_sessions": 42})})
    assert not claim_dispatch(conn, forged, NOW, **scope)
    assert not claim_dispatch(conn, item.model_copy(update={"prompt": "different"}), NOW, **scope)
    assert claim_dispatch(conn, item, NOW, **scope)
    assert settle(conn, item, NOW, "delivered") == "delivered"
    assert settle(conn, item, NOW, "delivered") == "discarded"


def test_backup_restores_without_proactive_consent(tmp_path):
    from jarvis.study_backup import create_backup, restore_backup

    path = tmp_path / "study.db"
    c = connect(path)
    migrate(c)
    configure(c, Consent(expected_revision=None, provider="antigravity", enabled=True, confirmed=True))
    c.close()
    archive = tmp_path / "study.zip"
    restored = tmp_path / "restored.db"
    create_backup(path, archive)
    restore_backup(archive, restored)
    c = connect(restored)
    assert load(c).enabled is False
    c.close()
