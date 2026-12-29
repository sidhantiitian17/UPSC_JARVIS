"""App boundary proof: auth, explicit configuration, private state, and full-paper lifecycle."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import booklets, full_exam
from tests.test_pyq_full_exam import T0, seed

BASE = "/pyq/full-exams"
H = {"Authorization": "Bearer " + "x" * 32}
SPEC = {
    "year": 2025,
    "paper": "gs-paper-1",
    "series": "A",
    "question_count": 100,
    "duration_seconds": 7200,
    "correct_points": "2",
    "wrong_deduction": "2/3",
}


@pytest.fixture
def browser(tmp_path, monkeypatch):
    app = create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})
    monkeypatch.setattr(booklets, "PAPERS", booklets.PAPERS.copy())
    monkeypatch.setattr(full_exam, "_now", lambda: T0)
    with TestClient(app, headers=H) as client:
        conn = app.state.jarvis.conn
        yield client, conn, Path(conn.execute("pragma database_list").fetchone()[2])


def test_auth_no_download_read_only_preflight_and_strict_contract(browser, monkeypatch):
    c, conn, _ = browser
    denied = TestClient(c.app).get(BASE + "/current")
    assert denied.status_code == 401
    monkeypatch.setattr(booklets, "download_booklet", lambda *_: pytest.fail("No download from full mock"))
    result = c.post(BASE + "/preview", json=SPEC)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    assert result.json()["can_start"] is False and result.json()["eligible"] == 0
    assert "locally" in result.json()["reason"]
    assert set(result.json()) == {"can_start", "eligible", "expected", "preview_id", "reason"}
    assert c.post(BASE + "/preview", json=SPEC | {"question_count": "100"}).status_code == 422
    assert c.post(BASE + "/preview", json=SPEC | {"answer": "b"}).status_code == 422
    assert conn.execute("select count(*) from pyq_full_exam").fetchone()[0] == 0


def test_practice_resumes_finishes_once_and_allows_history_comparison(browser):
    c, conn, path = browser
    seed(conn, path)
    preview = c.post(BASE + "/preview", json=SPEC).json()
    assert preview["can_start"]
    stale = c.post(BASE, json=SPEC | {"wrong_deduction": "1", "preview_id": preview["preview_id"]})
    assert stale.status_code == 409
    run = c.post(BASE, json=SPEC | {"preview_id": preview["preview_id"]}).json()
    assert len(run["items"]) == 100 and run["result"] is None
    assert all("answer" not in item and "revision" not in item for item in run["items"])
    endpoint = f"{BASE}/{run['run_id']}"
    chosen = c.put(endpoint + "/choices/99", json={"choice": "b", "expected_version": 0})
    assert chosen.status_code == 200 and chosen.json()["version"] == 1
    assert c.put(endpoint + "/choices/99", json={"choice": "a", "expected_version": 0}).status_code == 409
    resumed = c.get(BASE + "/current").json()
    assert resumed["items"][98]["choice"] == "b" and resumed["expires_at"] == run["expires_at"]
    finished = c.post(endpoint + "/finish").json()
    assert finished["result"]["points"] == "2" and finished["items"] == []
    assert c.post(endpoint + "/finish").json() == finished == c.get(BASE + "/current").json()
    strategy = c.post(BASE + "/strategy", json=SPEC | {"attempts_a": 80, "attempts_b": 90}).json()
    assert strategy["status"] == "insufficient_history" and "a_expected_points" not in strategy


def test_privacy_delete_revokes_preview_and_active_source_drift_refuses_choice(browser):
    c, conn, path = browser
    seed(conn, path)
    before = c.post(BASE + "/preview", json=SPEC).json()["preview_id"]
    assert c.delete("/privacy/study_history?confirm=yes").status_code == 200
    assert c.post(BASE, json=SPEC | {"preview_id": before}).status_code == 409
    after = c.post(BASE + "/preview", json=SPEC).json()["preview_id"]
    assert after != before
    run = c.post(BASE, json=SPEC | {"preview_id": after}).json()
    conn.execute("update pyq set stem='A changed local prompt.' where number=1")
    res = c.put(f"{BASE}/{run['run_id']}/choices/1", json={"choice": "b", "expected_version": 0})
    assert res.status_code == 409
    row = conn.execute("select version,choices_json from pyq_full_exam").fetchone()
    assert tuple(row) == (0, "{}")
