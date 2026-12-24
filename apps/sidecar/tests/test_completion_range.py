from datetime import date, timedelta

from tests.test_long_range_planner import fixture, request
from tests.test_multiday_recovery import session

PATH = "/planner/completion-range"


def body(c):
    plan = request(c)
    plan["weekday_capacity"] = [120] * 7
    plan["day_overrides"] = []
    return {"plan": plan, "conservative_capacity_percent": 50, "history_days": 7}


def test_conditional_range_and_sparse_observation(tmp_path, monkeypatch):
    c, state = fixture(tmp_path, monkeypatch)
    payload = body(c)
    payload["plan"]["targets"][0]["remaining_minutes"] = 50
    payload["plan"]["targets"][1]["remaining_minutes"] = 50
    before = state.conn.total_changes
    r = c.post(PATH, json=payload)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["higher"]["completion_day"] == "2028-02-28"
    assert out["conservative"]["completion_day"] == "2028-02-29"
    assert out["conditional_range"] == ["2028-02-28", "2028-02-29"]
    assert out["observation"]["zero_days"] == 7
    assert out["observation"]["recorded_average_seconds"] is None
    assert out["preview_only"] is True
    assert state.conn.total_changes == before


def test_unknown_capacity_and_shortfall_abstain(tmp_path, monkeypatch):
    c, _ = fixture(tmp_path, monkeypatch)
    payload = body(c)
    payload["plan"]["day_overrides"] = [{"day": "2028-02-29", "capacity_minutes": None}]
    out = c.post(PATH, json=payload).json()
    assert out["higher"]["completion_day"] is None
    assert out["higher"]["status"] == "unknown"
    assert out["conditional_range"] is None
    payload["plan"]["day_overrides"] = []
    out = c.post(PATH, json=payload).json()
    assert out["conservative"]["status"] == "shortfall"
    assert out["conservative"]["known_shortfall_minutes"] == 50
    assert out["conditional_range"] is None


def test_bad_or_stale_inputs_refused(tmp_path, monkeypatch):
    c, _ = fixture(tmp_path, monkeypatch)
    payload = body(c)
    assert c.post(PATH, json={**payload, "conservative_capacity_percent": True}).status_code == 422
    payload["plan"]["expected_generation"] = "0" * 64
    assert c.post(PATH, json=payload).status_code == 409


def test_observed_receipts_include_zero_days_and_never_change_capacity(tmp_path, monkeypatch):
    c, state = fixture(tmp_path, monkeypatch)
    payload = body(c)
    original = c.post(PATH, json=payload).json()
    today = date(2028, 2, 28)
    for days in (1, 3, 5):
        session(state.conn, today - timedelta(days=days), 1200, verified=True)
    session(state.conn, today - timedelta(days=2), 600, verified=False)
    state.conn.commit()
    out = c.post(PATH, json=payload).json()
    o = out["observation"]
    assert o["nonzero_days"] == 3 and o["zero_days"] == 4
    assert o["recorded_verified_seconds"] == 3600
    assert o["recorded_average_seconds"] == 3600 // 7
    assert out["higher"] == original["higher"]
    state.conn.execute("update study_session set focused_seconds=86401 where id=1")
    state.conn.commit()
    corrupt = c.post(PATH, json=payload).json()["observation"]
    assert corrupt["unknown_days"] == 1
    assert corrupt["recorded_average_seconds"] is None
