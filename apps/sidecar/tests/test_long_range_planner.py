from datetime import UTC, datetime

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.syllabus.ontology import FlatNode

AUTH = {"Authorization": "Bearer " + "x" * 32}
START = "2028-02-28"
DEADLINE = "2028-03-03"


def fixture(tmp_path, monkeypatch):
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: datetime(2028, 2, 28, 12, tzinfo=UTC))
    app = create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})
    state = app.state.jarvis
    state.apply_ontology(
        [
            FlatNode("s", None, "Synthetic subject", "subject", None, 0, None, True, "owner"),
            FlatNode("m1", "s", "Synthetic microtheme 1", "microtheme", None, 0, None, True, "owner"),
            FlatNode("m2", "s", "Synthetic microtheme 2", "microtheme", None, 1, None, True, "owner"),
        ]
    )
    c = TestClient(app, headers=AUTH)
    return c, state


def request(c):
    roster = c.get("/planner/long-range/eligible").json()
    return {
        "start_day": START,
        "deadline_day": DEADLINE,
        "expected_generation": roster["ontology_generation"],
        "targets": [
            {"node_id": n["node_id"], "lineage_sha256": n["lineage_sha256"], "remaining_minutes": 100}
            for n in roster["nodes"]
        ],
        "weekday_capacity": [60] * 7,
        "day_overrides": [{"day": "2028-02-29", "capacity_minutes": None}],
        "revision_buffer_days": 1,
        "review_reserve_minutes": 10,
    }


def test_backwards_leap_day_shortfall_and_no_write(tmp_path, monkeypatch):
    c, state = fixture(tmp_path, monkeypatch)
    before = state.conn.total_changes
    body = request(c)
    r = c.post("/planner/long-range", json=body)
    assert r.status_code == 200, r.text
    data = r.json()
    assert [d["day"] for d in data["days"]] == ["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02"]
    assert data["days"][1]["status"] == "unknown"
    assert data["days"][3]["status"] == "revision-buffer"
    assert data["days"][3]["allocated_minutes"] == 0
    assert data["total_requested_minutes"] == 200 and data["total_allocated_minutes"] == 100
    assert data["total_shortfall_minutes"] == 100
    assert data["targets"][0]["allocated_minutes"] == 100
    assert data["unknown_days"] == 1
    assert c.post("/planner/long-range", json=body).json()["preview_digest"] == data["preview_digest"]
    assert state.conn.total_changes == before
    assert c.post("/planner/long-range", json={**body, "deadline_day": START}).status_code == 422
    assert c.post("/planner/long-range", json={**body, "targets": body["targets"] * 2}).status_code == 422


def test_reservations_overlap_invalid_state_and_exclusive_deadline(tmp_path, monkeypatch):
    import json
    from datetime import date, timedelta

    from tests.test_multiday_recovery import date_at, save_plan, session

    c, state = fixture(tmp_path, monkeypatch)
    conn = state.conn
    start = date.fromisoformat(START)
    save_plan(conn, start, 20, 5)
    session(conn, start, 61)
    calendar = {"revision": "a" * 32, "items": []}
    instant = datetime.fromisoformat(date_at(start, 9))
    for i, duration in enumerate((20, 30)):
        calendar["items"].append(
            {
                "id": f"{i + 1:032x}",
                "title": f"Mock {i}",
                "kind": "mock",
                "local_date": instant.date().isoformat(),
                "local_time": instant.strftime("%H:%M"),
                "utc_offset": instant.strftime("%z")[:3] + ":" + instant.strftime("%z")[3:],
                "starts_utc": instant.isoformat(),
                "duration_minutes": duration,
            }
        )
    conn.execute("insert into setting values ('owner_mock_calendar_v1',?)", (json.dumps(calendar),))
    conn.execute("insert into setting values (?,?)", (f"plan:{start + timedelta(days=2)}", b"bad"))
    conn.commit()
    before = conn.total_changes
    body = request(c)
    draft = c.post("/planner/long-range", json=body).json()
    first = draft["days"][0]
    assert first["mock_booked_minutes"] == 30
    assert first["existing_commitment_minutes"] == 25
    assert first["recorded_focus_seconds"] == 61
    assert first["elapsed_reserved_minutes"] == 2
    assert first["overbooked_minutes"] == 7
    assert first["status"] == "overbooked" and first["allocated_minutes"] == 0
    assert draft["days"][2]["status"] == "unknown" and draft["total_allocated_minutes"] == 0
    assert draft["total_shortfall_minutes"] == 200
    assert conn.total_changes == before
    assert (
        c.post(
            "/planner/long-range",
            json={**body, "day_overrides": [{"day": DEADLINE, "capacity_minutes": 960}]},
        ).status_code
        == 422
    )


def test_generation_aba_and_max_bounds(tmp_path, monkeypatch):
    c, state = fixture(tmp_path, monkeypatch)
    original = request(c)

    def nodes(title):
        return [
            FlatNode("s", None, "Synthetic subject", "subject", None, 0, None, True, "owner"),
            FlatNode("m1", "s", title, "microtheme", None, 0, None, True, "owner"),
            FlatNode("m2", "s", "Synthetic microtheme 2", "microtheme", None, 1, None, True, "owner"),
        ]

    state.apply_ontology(nodes("Changed"))
    assert c.post("/planner/long-range", json=original).status_code == 409
    state.apply_ontology(nodes("Synthetic microtheme 1"))
    assert c.post("/planner/long-range", json=original).status_code == 409
    current = request(c)
    assert current["expected_generation"] != original["expected_generation"]
    assert c.post("/planner/long-range", json=current).status_code == 200
    bad = {**current["targets"][0], "lineage_sha256": "0" * 64}
    assert c.post("/planner/long-range", json={**current, "targets": [bad]}).status_code == 409
    assert (
        c.post("/planner/long-range", json={**current, "targets": [current["targets"][0]] * 65}).status_code
        == 422
    )
    assert c.post("/planner/long-range", json={**current, "revision_buffer_days": 5}).status_code == 422
    all_buffer = c.post("/planner/long-range", json={**current, "revision_buffer_days": 4}).json()
    assert all_buffer["total_allocated_minutes"] == 0
    assert all_buffer["total_shortfall_minutes"] == 200


def test_whole_roster_snapshot_once_and_unrelated_tamper_latches(tmp_path, monkeypatch):
    from jarvis.syllabus import active_ontology

    c, state = fixture(tmp_path, monkeypatch)
    calls = []
    original_hash = active_ontology._hash_roster

    def counted(rows):
        calls.append(len(rows))
        return original_hash(rows)

    monkeypatch.setattr(active_ontology, "_hash_roster", counted)
    body = request(c)
    assert calls == [3]
    before = state.conn.total_changes
    calls.clear()
    assert c.post("/planner/long-range", json=body).status_code == 200
    assert calls == [3]
    assert state.conn.total_changes == before
    # A node unrelated to the selected target is still part of current authority.
    body["targets"] = body["targets"][:1]
    state.conn.execute("update syllabus_node set title='Tampered unrelated node' where id='m2'")
    state.conn.commit()
    calls.clear()
    assert c.post("/planner/long-range", json=body).status_code == 409
    assert calls == [3]
    assert not state.ontology_available
    assert state.conn.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
    state.conn.execute("update syllabus_node set title='Synthetic microtheme 2' where id='m2'")
    state.conn.commit()
    assert c.get("/planner/long-range/eligible").status_code == 409
    # Byte restoration cannot revive the previous generation.
    state.apply_ontology(
        [
            FlatNode("s", None, "Synthetic subject", "subject", None, 0, None, True, "owner"),
            FlatNode("m1", "s", "Synthetic microtheme 1", "microtheme", None, 0, None, True, "owner"),
            FlatNode("m2", "s", "Synthetic microtheme 2", "microtheme", None, 1, None, True, "owner"),
        ]
    )
    refreshed = c.get("/planner/long-range/eligible").json()
    assert refreshed["ontology_generation"] != body["expected_generation"]
    assert c.post("/planner/long-range", json=body).status_code == 409
    # GET also latches a newly observed unrelated corruption.
    state.conn.execute("update syllabus_node set title='Tampered again' where id='m2'")
    state.conn.commit()
    assert c.get("/planner/long-range/eligible").status_code == 409
    assert not state.ontology_available


def test_planner_latch_refuses_long_range_capacity_after_unresolved_transaction(tmp_path, monkeypatch):
    c, state = fixture(tmp_path, monkeypatch)
    body = request(c)
    assert c.post("/planner/long-range", json=body).status_code == 200
    # The topic-day COMMIT/ROLLBACK regression proves how the real latch is set.
    # Both long-range entry points must honor the same existing authority.
    state.planner_authority_unavailable = True
    assert c.get("/planner/long-range/eligible").status_code == 503
    result = c.post("/planner/long-range", json=body)
    assert result.status_code == 503
    assert "days" not in result.json()
