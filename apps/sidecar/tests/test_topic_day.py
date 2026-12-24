import json
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.routers import planner

AUTH = {"Authorization": "Bearer " + "t" * 32}
URL = "/planner/topic-day"


def setup(tmp_path, monkeypatch):
    now = datetime(2027, 1, 5, 12, tzinfo=UTC)
    monkeypatch.setattr(planner, "current_time", lambda: now)
    app = create_app("t" * 32, data_dir=tmp_path, provider_builder=lambda *_args: {})
    db = app.state.jarvis.conn
    db.executemany(
        "insert into syllabus_node(id,parent_id,title,kind,target_pages,reviewed,source) "
        "values(?,?,?,?,?,?,?)",
        [
            ("day.s1", None, "Subject A", "subject", None, 1, "owner"),
            ("day.m1", "day.s1", "Theme A", "microtheme", 30, 1, "owner"),
            ("day.s2", None, "Subject B", "subject", None, 0, "draft"),
            ("day.m2", "day.s2", "Theme B", "microtheme", None, 0, "draft"),
        ],
    )
    return TestClient(app, headers=AUTH), db, now.astimezone().date()


def add_event(c, day, time):
    rev = c.get("/mock-calendar").json()["revision"]
    local = datetime.fromisoformat(f"{day}T{time}").astimezone()
    offset = local.strftime("%z")
    assert (
        c.post(
            "/mock-calendar",
            json={
                "title": f"Fixture {time}",
                "kind": "mock",
                "local_date": str(day),
                "local_time": time,
                "utc_offset": offset[:3] + ":" + offset[3:],
                "duration_minutes": 60,
                "expected_revision": rev,
            },
        ).status_code
        == 200
    )


def test_exact_budget_overlap_and_source_projection(tmp_path, monkeypatch):
    c, db, day = setup(tmp_path, monkeypatch)
    add_event(c, day, "10:00")
    add_event(c, day, "10:30")
    before = list(map(tuple, db.execute("select * from setting order by key")))
    request = {"day": str(day), "available_minutes": 180, "node_ids": ["day.m1", "day.m2"]}
    response = c.post(URL, json=request)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["mock_booked_minutes"] == result["mock_reserved_minutes"] == 90
    assert result["review_eligible_now"] == 0
    assert result["study_minutes"] == 90
    assert sum(row["minutes"] for row in result["topics"]) == 90
    assert sum(row["minutes"] for row in result["subjects"]) == 90
    assert (
        result["mock_reserved_minutes"]
        + result["review_minutes"]
        + result["study_minutes"]
        + result["unallocated_minutes"]
        == 180
    )
    by_node = {row["node_id"]: row for row in result["topics"]}
    assert by_node["day.m1"]["coverage_percent"] == 0
    assert by_node["day.m2"]["coverage_percent"] is None
    assert by_node["day.m2"]["source"] == "draft"
    assert list(map(tuple, db.execute("select * from setting order by key"))) == before


def test_invalid_overlap_short_budget_and_existing_commit(tmp_path, monkeypatch):
    c, db, day = setup(tmp_path, monkeypatch)
    body = {"day": str(day), "available_minutes": 60, "node_ids": ["day.m1", "day.m2"]}
    for ids in [["day.s1", "day.m1"], ["day.m1", "day.m1"], ["invented"]]:
        assert c.post(URL, json={**body, "node_ids": ids}).status_code == 422
    short = c.post(URL, json={**body, "available_minutes": 30}).json()
    assert short["status"] == "needs_adjustment" and short["study_minutes"] == 0
    future = c.post(URL, json={**body, "day": str(day + timedelta(days=1))}).json()
    assert future["review_eligible_now"] is None and future["review_minutes"] == 0
    db.execute("insert into setting(key,value_json) values(?,?)", (f"plan:{day}", json.dumps({"blocks": []})))
    before = list(map(tuple, db.execute("select * from setting order by key")))
    blocked = c.post(URL, json=body).json()
    assert blocked["status"] == "existing_commitment" and blocked["study_minutes"] == 0
    assert list(map(tuple, db.execute("select * from setting order by key"))) == before


def test_explicit_confirm_revision_restore_generic_conflict_and_clear(tmp_path, monkeypatch):
    from contextlib import closing

    from jarvis.db.migrate import connect
    from jarvis.planner import topic_day
    from jarvis.study_backup import create_backup, restore_backup

    c, db, day = setup(tmp_path, monkeypatch)
    body = {"day": str(day), "available_minutes": 120, "node_ids": ["day.m1", "day.m2"]}
    draft = c.post(URL, json=body).json()
    payload = {
        **body,
        "preview_digest": draft["preview_digest"],
        "expected_revision": draft["schedule_revision"],
        "confirmed": False,
        "replace_existing": False,
    }
    confirm = "/planner/topic-schedule/confirm"
    assert c.post(confirm, json=payload).status_code == 422
    payload["confirmed"] = True
    saved = c.post(confirm, json=payload)
    assert saved.status_code == 200, saved.text
    snapshot = saved.json()
    assert snapshot["saved"]["draft"]["study_minutes"] == 120
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json() == snapshot
    assert c.post(confirm, json=payload).status_code == 409
    assert db.execute("select 1 from setting where key=?", (f"plan:{day}",)).fetchone() is None
    ordinary = c.post("/planner/plan", json={"free_hours": 2}).json()
    assert (
        c.post(
            "/planner/commit",
            json={
                "free_hours": 2,
                "preview_date": ordinary["preview_date"],
                "preview_digest": ordinary["preview_digest"],
            },
        ).status_code
        == 409
    )
    archive, restored = tmp_path / "schedule.zip", tmp_path / "restored.db"
    create_backup(tmp_path / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert topic_day.schedule_view(copy, day).model_dump(mode="json") == snapshot

    body["available_minutes"] = 180
    draft = c.post(URL, json=body).json()
    payload = {
        **body,
        "preview_digest": draft["preview_digest"],
        "expected_revision": draft["schedule_revision"],
        "confirmed": True,
        "replace_existing": False,
    }
    assert c.post(confirm, json=payload).status_code == 409
    payload["replace_existing"] = True
    add_event(c, day, "15:00")  # changed booking invalidates previous preview
    assert c.post(confirm, json=payload).status_code == 409
    fresh = c.post(URL, json=body).json()
    assert fresh["study_minutes"] == 120
    assert (
        c.post(
            confirm,
            json={
                **payload,
                "preview_digest": fresh["preview_digest"],
                "expected_revision": fresh["schedule_revision"],
            },
        ).status_code
        == 200
    )
    stale = c.post(URL, json=body).json()
    assert c.delete("/privacy/study_history?confirm=yes").status_code == 200
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json()["saved"] is None
    assert (
        c.post(
            confirm,
            json={
                **payload,
                "preview_digest": stale["preview_digest"],
                "expected_revision": stale["schedule_revision"],
            },
        ).status_code
        == 409
    )


def test_remove_needs_exact_revision_and_confirm(tmp_path, monkeypatch):
    c, _, day = setup(tmp_path, monkeypatch)
    body = {"day": str(day), "available_minutes": 120, "node_ids": ["day.m1"]}
    draft = c.post(URL, json=body).json()
    snapshot = c.post(
        "/planner/topic-schedule/confirm",
        json={
            **body,
            "preview_digest": draft["preview_digest"],
            "expected_revision": draft["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    ).json()
    clear = "/planner/topic-schedule/clear"
    payload = {"day": str(day), "expected_revision": snapshot["revision"], "confirmed": False}
    assert c.post(clear, json=payload).status_code == 422
    payload["confirmed"] = True
    assert c.post(clear, json=payload).status_code == 200
    assert c.post(clear, json=payload).status_code == 409
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json()["saved"] is None
