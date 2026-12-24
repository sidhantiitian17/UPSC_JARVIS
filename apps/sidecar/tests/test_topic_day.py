import json
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.routers import planner
from jarvis.syllabus.ontology import FlatNode

AUTH = {"Authorization": "Bearer " + "t" * 32}
URL = "/planner/topic-day"


def setup(tmp_path, monkeypatch):
    now = datetime(2027, 1, 5, 12, tzinfo=UTC)
    monkeypatch.setattr(planner, "current_time", lambda: now)
    app = create_app("t" * 32, data_dir=tmp_path, provider_builder=lambda *_args: {})
    db = app.state.jarvis.conn
    app.state.jarvis.apply_ontology(
        [
            FlatNode("day.s1", None, "Subject A", "subject", None, 0, None, True, "owner"),
            FlatNode("day.m1", "day.s1", "Theme A", "microtheme", None, 0, 30, True, "owner"),
            FlatNode("day.s2", None, "Subject B", "subject", None, 1, None, False, "draft"),
            FlatNode("day.m2", "day.s2", "Theme B", "microtheme", None, 0, None, False, "draft"),
        ]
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
        restored_view = topic_day.schedule_view(copy, day).model_dump(mode="json")
        assert restored_view["revision"] != snapshot["revision"]
        assert restored_view == {
            **snapshot,
            "revision": restored_view["revision"],
            "saved_authority_matches": None,
        }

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


def test_topic_preview_active_stamp_retained_and_aba(tmp_path, monkeypatch):
    c, db, day = setup(tmp_path, monkeypatch)
    state = c.app.state.jarvis

    def loaded(title):
        return [
            FlatNode("active.s", None, "Subject", "subject", None, 0, None, True, "owner"),
            FlatNode("active.m", "active.s", title, "microtheme", None, 0, 30, False, "draft"),
        ]

    state.apply_ontology(loaded("A"))
    body = {"day": str(day), "available_minutes": 60, "node_ids": ["active.m"]}
    before = db.total_changes
    draft = c.post(URL, json=body).json()
    assert draft["ontology_stamp"]["ontology_generation"]
    assert not draft["topics"][0]["reviewed"]
    assert any("unreviewed" in note.lower() for note in draft["notes"])
    assert db.total_changes == before
    state.apply_ontology(loaded("B"))
    state.apply_ontology(loaded("A"))
    confirm = {
        **body,
        "preview_digest": draft["preview_digest"],
        "expected_revision": draft["schedule_revision"],
        "confirmed": True,
        "replace_existing": False,
    }
    assert c.post("/planner/topic-schedule/confirm", json=confirm).status_code == 409
    fresh = c.post(URL, json=body).json()
    assert fresh["ontology_stamp"]["ontology_generation"] != draft["ontology_stamp"]["ontology_generation"]
    db.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) "
        "values ('session','999','node','active.m','tag')"
    )
    db.commit()
    state.apply_ontology([loaded("A")[0]])
    assert db.execute("select 1 from syllabus_node where id='active.m'").fetchone()
    assert c.post(URL, json=body).status_code == 422


def test_historical_reservation_survives_corrupt_roster_and_can_clear(tmp_path, monkeypatch):
    from jarvis.planner import multiday, topic_day
    from jarvis.syllabus import active_ontology

    c, db, day = setup(tmp_path, monkeypatch)
    state = c.app.state.jarvis
    calls = []
    original = active_ontology._hash_roster

    def count(rows):
        calls.append(len(rows))
        return original(rows)

    monkeypatch.setattr(active_ontology, "_hash_roster", count)
    body = {"day": str(day), "available_minutes": 60, "node_ids": ["day.m1"]}
    draft = c.post(URL, json=body).json()
    assert len(calls) == 1
    payload = {
        **body,
        "preview_digest": draft["preview_digest"],
        "expected_revision": draft["schedule_revision"],
        "confirmed": True,
        "replace_existing": False,
    }
    calls.clear()
    saved = c.post("/planner/topic-schedule/confirm", json=payload).json()
    assert len(calls) == 1 and saved["saved_authority_matches"] is True
    raw = db.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()[0]
    # Healthy read indicates current stamp, never rewrites settings.
    before = db.total_changes
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json() == saved
    assert db.total_changes == before
    # Unrelated active-node tamper retires authority while preserving reservation.
    db.execute("update syllabus_node set title='unrelated tamper' where id='day.m2'")
    db.commit()
    view = c.get("/planner/topic-schedule", params={"day": str(day)}).json()
    assert view["saved"]["draft"]["study_minutes"] == 60
    assert view["saved_authority_matches"] is None
    assert not state.ontology_available
    assert db.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()[0] == raw
    assert c.post(URL, json=body).status_code == 409
    # Simulate exact historic unbound record; remains a reservation, not current authority.
    historical = json.loads(raw)
    historical["plans"][str(day)]["draft"].pop("ontology_stamp")
    db.execute("update setting set value_json=? where key=?", (json.dumps(historical), topic_day.KEY))
    db.commit()
    restored = topic_day._schedule(db)
    assert restored.plans[str(day)].draft.ontology_stamp is None
    assert multiday._commitment(db, restored, day)[:3] == ("topical", 60, 60)
    assert (
        c.get("/planner/topic-schedule", params={"day": str(day)}).json()["saved_authority_matches"] is None
    )
    assert (
        c.post(
            "/planner/topic-schedule/clear",
            json={"day": str(day), "expected_revision": historical["revision"], "confirmed": True},
        ).status_code
        == 200
    )
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json()["saved"] is None


def test_commit_denial_confirm_clear_roll_back_and_retry(tmp_path, monkeypatch):
    import sqlite3

    c, db, day = setup(tmp_path, monkeypatch)
    body = {"day": str(day), "available_minutes": 60, "node_ids": ["day.m1"]}
    draft = c.post(URL, json=body).json()
    payload = {
        **body,
        "preview_digest": draft["preview_digest"],
        "expected_revision": draft["schedule_revision"],
        "confirmed": True,
        "replace_existing": False,
    }

    def deny_commit(action, arg, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg == "COMMIT"
            else sqlite3.SQLITE_OK
        )

    db.set_authorizer(deny_commit)
    assert c.post("/planner/topic-schedule/confirm", json=payload).status_code == 503
    assert not db.in_transaction
    db.set_authorizer(None)
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json()["saved"] is None
    saved = c.post("/planner/topic-schedule/confirm", json=payload).json()
    assert saved["saved"]["draft"]["study_minutes"] == 60
    assert c.post("/planner/topic-schedule/confirm", json=payload).status_code == 409
    replacement_body = {**body, "available_minutes": 90}
    replacement_draft = c.post(URL, json=replacement_body).json()
    replacement = {
        **replacement_body,
        "preview_digest": replacement_draft["preview_digest"],
        "expected_revision": replacement_draft["schedule_revision"],
        "confirmed": True,
        "replace_existing": True,
    }
    db.set_authorizer(deny_commit)
    assert c.post("/planner/topic-schedule/confirm", json=replacement).status_code == 503
    assert not db.in_transaction
    db.set_authorizer(None)
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json() == saved
    saved = c.post("/planner/topic-schedule/confirm", json=replacement).json()
    assert saved["saved"]["draft"]["study_minutes"] == 90
    assert c.post("/planner/topic-schedule/confirm", json=replacement).status_code == 409
    clear = {"day": str(day), "expected_revision": saved["revision"], "confirmed": True}
    db.set_authorizer(deny_commit)
    assert c.post("/planner/topic-schedule/clear", json=clear).status_code == 503
    assert not db.in_transaction
    db.set_authorizer(None)
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).json() == saved
    assert c.post("/planner/topic-schedule/clear", json=clear).status_code == 200
    assert c.post("/planner/topic-schedule/clear", json=clear).status_code == 409


def test_failed_rollback_latches_capacity_unavailable(tmp_path, monkeypatch):
    import sqlite3

    from tests.test_antigravity_pair import rpc

    c, db, day = setup(tmp_path, monkeypatch)
    mcp = TestClient(c.app, base_url="http://127.0.0.1:8765", client=("127.0.0.1", 50001))
    token = mcp.post("/antigravity/pair", headers=AUTH, json={"approved": True}).json()["capability"]
    assert rpc(mcp, token, "tools/call", {"name": "daily_study_context", "arguments": {}}).status_code == 200
    body = {"day": str(day), "available_minutes": 60, "node_ids": ["day.m1"]}
    draft = c.post(URL, json=body).json()
    saved = c.post(
        "/planner/topic-schedule/confirm",
        json={
            **body,
            "preview_digest": draft["preview_digest"],
            "expected_revision": draft["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    ).json()
    clear = {"day": str(day), "expected_revision": saved["revision"], "confirmed": True}

    def deny_transaction(action, arg, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK")
            else sqlite3.SQLITE_OK
        )

    db.set_authorizer(deny_transaction)
    assert c.post("/planner/topic-schedule/clear", json=clear).status_code == 503
    assert db.in_transaction
    db.set_authorizer(None)
    for endpoint, payload in (
        ("/planner/plan", {"free_hours": 2}),
        ("/planner/recovery", {"remaining_minutes": 60}),
        (
            "/planner/multiday-recovery",
            {
                "missed_days": [str(day - timedelta(days=1))],
                "future_days": [{"day": str(day + timedelta(days=1)), "capacity_minutes": 60}],
            },
        ),
        ("/planner/horizon", {"exam_date": str(day + timedelta(days=30)), "weekdays": [1], "free_hours": 2}),
        (URL, body),
    ):
        assert c.post(endpoint, json=payload).status_code == 503
    assert c.get("/planner/topic-schedule", params={"day": str(day)}).status_code == 503
    assert c.get("/study-agent/context").status_code == 503
    refused = rpc(mcp, token, "tools/call", {"name": "daily_study_context", "arguments": {}})
    assert refused.status_code == 503 and "result" not in refused.json()
    # Cleanup in fixture only; the process latch deliberately persists.
    db.rollback()
    assert not db.in_transaction
    assert c.post("/planner/plan", json={"free_hours": 2}).status_code == 503
    assert c.get("/study-agent/context").status_code == 503
