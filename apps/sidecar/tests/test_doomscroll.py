"""M13.3 doomscroll detector remainder: second opt-in, planned-window sampling with
server validation, custom app rules, context column (specs/focus-guard.feature)."""

import hashlib
import json
import re
from datetime import UTC, datetime, time, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import Migration, _statements
from jarvis.db.pins import sql_digest

H = {"Authorization": "Bearer " + "t" * 32}
MIGRATIONS = Path(__file__).parents[1] / "src" / "jarvis" / "db" / "migrations"
PINS = Path(__file__).parents[1] / "src" / "jarvis" / "db" / "pins"


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app("t" * 32, data_dir=tmp_path / "d"))


def put(client, body):
    r = client.put("/settings", headers=H, json=body)
    assert r.status_code == 200, r.text
    return r.json()


def start_for_today(now: datetime) -> datetime:
    """Keep the seeded plan on the sample's local day even just after midnight."""
    midnight = datetime.combine(now.astimezone().date(), time.min).astimezone(UTC)
    return max(midnight, now - timedelta(minutes=10))


def seed_planned_window(client, start: datetime, *, plan_revision: str | None = None) -> None:
    """Write today's plan + planned_start record the way planner.start_delay does."""
    conn = client.app.state.jarvis.conn
    day = start.astimezone().date()
    plan = json.dumps({"blocks": []})
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (f"plan:{day}", plan),
    )
    record = {
        "plan_revision": plan_revision or hashlib.sha256(plan.encode()).hexdigest(),
        "expected_revision": None,
        "planned_start": start.astimezone(UTC).isoformat(),
        "document_id": 1,
        "chunk_id": 1,
        "revision": "r1",
        "source_digest": "x" * 64,
        "created_at": (start - timedelta(hours=1)).astimezone(UTC).isoformat(),
        "end_at": datetime.combine(day + timedelta(days=1), time.min).astimezone().isoformat(),
        "session_id": None,
    }
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (f"planned_start:{day}", json.dumps(record)),
    )


def planned_sample(ts: datetime) -> dict:
    return {
        "ts": ts.astimezone(UTC).isoformat(),
        "category": "distraction",
        "app": "Steam",
        "context": "planned",
    }


def stored(client) -> list[tuple]:
    return [
        tuple(r)
        for r in client.app.state.jarvis.conn.execute(
            "select category, app, context from focus_sample order by id"
        )
    ]


def test_second_opt_in_is_off_by_default_and_independent(client):
    s = client.get("/settings", headers=H).json()
    assert s["doomscroll_enabled"] is False and s["focus_app_rules"] == []
    put(client, {"focus_guard_enabled": True})
    s = client.get("/settings", headers=H).json()
    assert s["focus_guard_enabled"] is True and s["doomscroll_enabled"] is False
    # Focus Guard alone never authorises planned-window samples.
    now = datetime.now(UTC)
    seed_planned_window(client, start_for_today(now))
    r = client.post("/focus/samples", headers=H, json={"samples": [planned_sample(now)]})
    assert r.status_code == 409 and stored(client) == []
    # And the doomscroll opt-in alone never authorises in-session samples.
    put(client, {"focus_guard_enabled": False, "doomscroll_enabled": True})
    r = client.post(
        "/focus/samples",
        headers=H,
        json={
            "samples": [
                {"ts": now.isoformat(), "category": "study", "app": "Acrobat", "context": "session"}
            ]
        },
    )
    assert r.status_code == 409 and stored(client) == []


def test_planned_samples_inside_window_are_stored_with_context(client):
    put(client, {"doomscroll_enabled": True})
    now = datetime.now(UTC)
    seed_planned_window(client, start_for_today(now))
    r = client.post("/focus/samples", headers=H, json={"samples": [planned_sample(now)] * 12})
    assert r.status_code == 200 and r.json()["stored"] == 12
    assert stored(client) == [("distraction", "Steam", "planned")] * 12
    s = client.get("/focus/summary?days=14", headers=H).json()
    assert s["doomscroll_enabled"] is True and len(s["days"]) == 14
    assert s["days"][-1]["planned_distraction_minutes"] == 1.0
    assert s["days"][-1]["session_distraction_minutes"] == 0.0
    assert s["totals"]["planned_distraction_minutes"] == 1.0
    assert s["totals"]["distraction_minutes"] == 1.0


def test_server_refuses_planned_samples_outside_the_window_atomically(client):
    put(client, {"doomscroll_enabled": True, "focus_minutes": 50})
    now = datetime.now(UTC)
    start = start_for_today(now)
    seed_planned_window(client, start)
    for bad_ts in (start - timedelta(minutes=1), start + timedelta(minutes=51), now + timedelta(minutes=30)):
        r = client.post(
            "/focus/samples", headers=H, json={"samples": [planned_sample(now), planned_sample(bad_ts)]}
        )
        assert r.status_code == 409, (bad_ts, r.text)
    assert stored(client) == []  # whole batch refused, nothing half-stored


def test_server_refuses_planned_samples_without_a_current_plan(client):
    put(client, {"doomscroll_enabled": True})
    now = datetime.now(UTC)
    r = client.post("/focus/samples", headers=H, json={"samples": [planned_sample(now)]})
    assert r.status_code == 409 and stored(client) == []
    seed_planned_window(client, start_for_today(now), plan_revision="0" * 64)  # stale plan
    r = client.post("/focus/samples", headers=H, json={"samples": [planned_sample(now)]})
    assert r.status_code == 409 and stored(client) == []


def test_doomscroll_status_reports_window_and_rules(client):
    now = datetime.now(UTC)
    seed_planned_window(client, start_for_today(now))
    out = client.get("/focus/doomscroll", headers=H).json()
    assert out["enabled"] is False and out["app_rules"] == [] and out["planned_window"] is None
    put(
        client,
        {
            "doomscroll_enabled": True,
            "focus_app_rules": [
                {"app": " My Game ", "category": "distraction"},
                {"app": "Anki", "category": "neutral"},
            ],
        },
    )
    out = client.get("/focus/doomscroll", headers=H).json()
    assert out["enabled"] is True
    assert out["app_rules"] == [
        {"app": "My Game", "category": "distraction"},
        {"app": "Anki", "category": "neutral"},
    ]
    window = out["planned_window"]
    assert datetime.fromisoformat(window["start"]) <= now < datetime.fromisoformat(window["end"])


def test_custom_app_rules_are_validated(client):
    for body in (
        {"focus_app_rules": [{"app": "  ", "category": "study"}]},
        {"focus_app_rules": [{"app": "x" * 81, "category": "study"}]},
        {"focus_app_rules": [{"app": "Steam", "category": "gaming"}]},
        {"focus_app_rules": [{"app": f"app{i}", "category": "study"} for i in range(51)]},
        {"focus_app_rules": [{"app": "Steam", "category": "study", "title": "nope"}]},
    ):
        assert client.put("/settings", headers=H, json=body).status_code == 422, body
    # A repeated app (any case) keeps only the last rule.
    s = put(
        client,
        {
            "focus_app_rules": [
                {"app": "Steam", "category": "distraction"},
                {"app": "steam", "category": "neutral"},
            ]
        },
    )
    assert s["focus_app_rules"] == [{"app": "steam", "category": "neutral"}]
    s = put(client, {"focus_app_rules": []})
    assert s["focus_app_rules"] == []


def test_session_samples_default_to_session_context(client):
    put(client, {"focus_guard_enabled": True})
    now = datetime.now(UTC).isoformat()
    r = client.post(
        "/focus/samples", headers=H, json={"samples": [{"ts": now, "category": "study", "app": "A"}]}
    )
    assert r.status_code == 200 and stored(client) == [("study", "A", "session")]
    bad = {"ts": now, "category": "study", "app": "A", "context": "everywhere"}
    assert client.post("/focus/samples", headers=H, json={"samples": [bad]}).status_code == 422


def test_focus_sample_context_migration_adds_context_column_and_is_pinned():
    # By name, not number: renumbered to next free contiguous at PR turn.
    files = sorted(MIGRATIONS.glob("*_focus_sample_context.sql"))
    assert len(files) == 1, files
    text = files[0].read_text(encoding="utf-8")
    parts = re.split(r"(?m)^-- (up|down)\s*$", text)
    sections = dict(zip(parts[1::2], parts[2::2], strict=False))
    migration = Migration(
        int(files[0].stem[:4]), files[0].stem[5:], _statements(sections["up"]), _statements(sections["down"])
    )
    assert any("context" in stmt and "focus_sample" in stmt for stmt in migration.up)
    pin = json.loads((PINS / f"{files[0].stem}.json").read_text(encoding="utf-8"))
    assert pin == {"sha256": sql_digest(migration), "tables": []}


def test_prior_day_window_does_not_authorize_today(client):
    from jarvis.focus.service import validate_samples

    put(client, {"doomscroll_enabled": True, "focus_minutes": 50})
    day = datetime.now().date()
    midnight = datetime.combine(day, time.min).astimezone(UTC)
    seed_planned_window(client, midnight - timedelta(minutes=10))
    conn = client.app.state.jarvis.conn
    earlier = planned_sample(midnight - timedelta(microseconds=1))
    assert validate_samples(conn, [earlier], now=midnight) is None
    assert validate_samples(conn, [planned_sample(midnight)], now=midnight) is not None
    seed_planned_window(client, midnight)
    assert validate_samples(conn, [planned_sample(midnight)], now=midnight) is None
