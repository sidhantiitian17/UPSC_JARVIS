"""Explicit whole-allocation recovery, synthetic dated plans only."""

from datetime import UTC, datetime, time, timedelta

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.routers import planner
from jarvis.syllabus.ontology import FlatNode
from tests.test_multiday_recovery import session
from tests.test_topic_day import AUTH, add_event, setup

PATH = "/planner/topic-recovery"
SCHEDULE = "/planner/topic-schedule"


def fixture(tmp_path, monkeypatch):
    c, db, today = setup(tmp_path, monkeypatch)
    now = [datetime.combine(today, time(12)).astimezone(UTC)]
    monkeypatch.setattr(planner, "current_time", lambda: now[0])
    source = today - timedelta(days=3)
    now[0] -= timedelta(days=3)
    request = {"day": str(source), "available_minutes": 60, "node_ids": ["day.m1"]}
    draft = c.post("/planner/topic-day", json=request).json()
    saved = c.post(
        SCHEDULE + "/confirm",
        json={
            **request,
            "preview_digest": draft["preview_digest"],
            "expected_revision": draft["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    )
    assert saved.status_code == 200, saved.text
    now[0] += timedelta(days=3)
    destination = today + timedelta(days=2)
    body = {
        "expected_revision": saved.json()["revision"],
        "owner_uncompleted": True,
        "moves": [
            {
                "source_day": str(source),
                "node_id": "day.m1",
                "source_plan_digest": draft["preview_digest"],
                "destination_day": str(destination),
            }
        ],
        "future": [{"day": str(destination), "capacity_minutes": 180, "review_reserve_minutes": 15}],
        "exam_day": str(today + timedelta(days=15)),
        "revision_buffer_days": 3,
    }
    return c, db, today, now, source, destination, body, saved.json()["saved"]


def test_whole_move_preserves_history_capacity_and_explicit_withdrawal(tmp_path, monkeypatch):
    c, db, _, _, source, dest, body, original = fixture(tmp_path, monkeypatch)
    add_event(c, dest, "10:00")
    before = db.total_changes
    eligible = c.get(PATH + "/eligible").json()
    assert eligible["sources"][0]["minutes"] == 60
    p = c.post(PATH + "/preview", json=body)
    assert p.status_code == 200, p.text
    preview = p.json()
    assert preview["ready"]
    day = preview["destinations"][0]
    assert day["mock_minutes"] == 60 and day["requested_minutes"] == 60 and day["remaining_minutes"] == 45
    assert day["draft"]["study_minutes"] == 60 and day["draft"]["review_minutes"] == 15
    assert db.total_changes == before
    confirm = {**body, "preview_digest": preview["preview_digest"], "confirmed": True}
    assert c.post(PATH + "/confirm", json={**confirm, "confirmed": False}).status_code == 422
    assert db.total_changes == before
    saved = c.post(PATH + "/confirm", json=confirm)
    assert saved.status_code == 200, saved.text
    result = saved.json()
    assert c.get(SCHEDULE, params={"day": str(source)}).json()["saved"] == original
    assert c.get(SCHEDULE, params={"day": str(dest)}).json()["saved"]["draft"]["study_minutes"] == 60
    assert c.post(PATH + "/confirm", json=confirm).status_code == 409
    assert c.get(PATH + "/eligible").json()["sources"] == []
    assert (
        c.post(
            SCHEDULE + "/clear",
            json={"day": str(dest), "expected_revision": result["revision"], "confirmed": True},
        ).status_code
        == 409
    )
    assert (
        c.post(
            SCHEDULE + "/clear",
            json={"day": str(source), "expected_revision": result["revision"], "confirmed": True},
        ).status_code
        == 409
    )
    withdraw = {"batch_id": result["batch"]["id"], "expected_revision": result["revision"], "confirmed": True}
    assert c.post(PATH + "/withdraw", json={**withdraw, "confirmed": False}).status_code == 422
    import json

    ambiguous_withdraw = json.dumps(withdraw).replace(
        '"confirmed": true', '"confirmed": false,"confirmed": true'
    )
    refused = c.post(
        PATH + "/withdraw", content=ambiguous_withdraw, headers={"Content-Type": "application/json"}
    )
    assert refused.status_code == 422 and refused.headers["cache-control"] == "no-store"
    assert c.get(PATH + "/eligible").json()["recoveries"][0]["batch"]["id"] == result["batch"]["id"]
    withdrawn = c.post(PATH + "/withdraw", json=withdraw)
    assert withdrawn.status_code == 200 and withdrawn.headers["cache-control"] == "no-store"
    assert c.get(SCHEDULE, params={"day": str(dest)}).json()["saved"] is None
    assert c.get(SCHEDULE, params={"day": str(source)}).json()["saved"] == original
    assert len(c.get(PATH + "/eligible").json()["sources"]) == 1


def test_unknown_insufficient_collision_and_rollover_refuse(tmp_path, monkeypatch):
    c, db, today, now, _, dest, body, _ = fixture(tmp_path, monkeypatch)
    before = db.total_changes
    for capacity, review, expected in [
        (None, 15, "unknown"),
        (180, None, "unknown"),
        (60, 15, "insufficient"),
    ]:
        changed = {
            **body,
            "future": [{"day": str(dest), "capacity_minutes": capacity, "review_reserve_minutes": review}],
        }
        p = c.post(PATH + "/preview", json=changed).json()
        assert not p["ready"] and p["destinations"][0]["status"] == expected
        assert (
            c.post(
                PATH + "/confirm", json={**changed, "preview_digest": p["preview_digest"], "confirmed": True}
            ).status_code
            == 409
        )
    assert (
        c.post(
            PATH + "/preview",
            json={**body, "exam_day": str(dest + timedelta(days=1)), "revision_buffer_days": 1},
        ).status_code
        == 422
    )
    assert db.total_changes == before
    p = c.post(PATH + "/preview", json=body).json()
    now[0] += timedelta(days=1)
    assert (
        c.post(
            PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
        ).status_code
        == 409
    )
    now[0] -= timedelta(days=1)
    db.execute("insert into setting values (?,?)", (f"plan:{dest}", "{}"))
    blocked = c.post(PATH + "/preview", json=body).json()
    assert not blocked["ready"] and blocked["destinations"][0]["status"] == "collision"


def test_current_edition_stale_and_destination_focus_block_approval(tmp_path, monkeypatch):
    c, db, _, _, _, dest, body, _ = fixture(tmp_path, monkeypatch)
    p = c.post(PATH + "/preview", json=body).json()
    session(db, dest, 60)
    assert (
        c.post(
            PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
        ).status_code
        == 409
    )
    db.execute("delete from study_session")
    c.app.state.jarvis.apply_ontology(
        [
            FlatNode("day.s1", None, "Subject A", "subject", None, 0, None, True, "owner"),
            FlatNode("day.m1", "day.s1", "Changed Theme", "microtheme", None, 0, 30, True, "owner"),
        ]
    )
    assert c.post(PATH + "/preview", json=body).status_code == 409


def test_withdraw_refuses_destination_day_or_recorded_focus(tmp_path, monkeypatch):
    c, db, today, now, _, dest, body, _ = fixture(tmp_path, monkeypatch)
    p = c.post(PATH + "/preview", json=body).json()
    saved = c.post(
        PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
    ).json()
    request = {"batch_id": saved["batch"]["id"], "expected_revision": saved["revision"], "confirmed": True}
    session(db, dest, 60)
    before = db.total_changes
    assert c.post(PATH + "/withdraw", json=request).status_code == 409
    assert db.total_changes == before
    db.execute("delete from study_session")
    now[0] += timedelta(days=(dest - today).days)
    assert c.post(PATH + "/withdraw", json=request).status_code == 409
    assert c.get(SCHEDULE, params={"day": str(dest)}).json()["saved"] is not None


def test_recovery_backup_rotates_revision_preserves_ledger_and_withdraw(tmp_path, monkeypatch):
    from jarvis.db.migrate import connect
    from jarvis.planner import topic_day
    from jarvis.study_backup import create_backup, restore_backup

    c, db, _, _, source, dest, body, original = fixture(tmp_path, monkeypatch)
    p = c.post(PATH + "/preview", json=body).json()
    result = c.post(
        PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
    ).json()
    state = topic_day._schedule(db)
    archive = tmp_path / "recovery.zip"
    restored_dir = tmp_path / "restored"
    restored_dir.mkdir()
    create_backup(tmp_path / "jarvis.db", archive)
    restore_backup(archive, restored_dir / "jarvis.db")
    restored = connect(restored_dir / "jarvis.db")
    try:
        recovered = topic_day._schedule(restored)
        assert recovered.plans == state.plans and recovered.recoveries == state.recoveries
        assert recovered.revision != state.revision
    finally:
        restored.close()
    with TestClient(
        create_app("t" * 32, data_dir=restored_dir, provider_builder=lambda *_: {}), headers=AUTH
    ) as other:
        request = {
            "batch_id": result["batch"]["id"],
            "expected_revision": result["revision"],
            "confirmed": True,
        }
        assert other.post(PATH + "/withdraw", json=request).status_code == 409
        assert (
            other.post(
                PATH + "/withdraw", json={**request, "expected_revision": recovered.revision}
            ).status_code
            == 200
        )
        assert other.get(SCHEDULE, params={"day": str(source)}).json()["saved"] == original
        assert other.get(SCHEDULE, params={"day": str(dest)}).json()["saved"] is None
    # Active source database unchanged by isolated restore.
    assert topic_day._schedule(db) == state


def test_hidden_source_plan_change_and_failed_commit_are_atomic(tmp_path, monkeypatch):
    import json
    import sqlite3

    from jarvis.planner import topic_day

    c, db, _, _, source, dest, body, _ = fixture(tmp_path, monkeypatch)
    p = c.post(PATH + "/preview", json=body).json()
    raw = db.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()[0]
    changed = json.loads(raw)
    changed["plans"][str(source)]["confirmed_at"] = "2027-01-01T00:00:00+00:00"
    db.execute("update setting set value_json=? where key=?", (json.dumps(changed), topic_day.KEY))
    assert (
        c.post(
            PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
        ).status_code
        == 409
    )
    db.execute("update setting set value_json=? where key=?", (raw, topic_day.KEY))
    fresh = c.post(PATH + "/preview", json=body).json()

    def deny(action, arg1, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg1 == "COMMIT"
            else sqlite3.SQLITE_OK
        )

    db.set_authorizer(deny)
    try:
        assert (
            c.post(
                PATH + "/confirm", json={**body, "preview_digest": fresh["preview_digest"], "confirmed": True}
            ).status_code
            == 503
        )
        assert not db.in_transaction
    finally:
        db.set_authorizer(None)
    assert db.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()[0] == raw
    assert c.get(SCHEDULE, params={"day": str(dest)}).json()["saved"] is None
    assert (
        c.post(
            PATH + "/confirm", json={**body, "preview_digest": fresh["preview_digest"], "confirmed": True}
        ).status_code
        == 200
    )


def test_corrupt_recovery_ledger_refuses_backup_and_privacy_can_clear(tmp_path, monkeypatch):
    import json

    import pytest

    from jarvis.planner import topic_day
    from jarvis.study_backup import BackupError, create_backup

    c, db, _, _, _, _, body, _ = fixture(tmp_path, monkeypatch)
    p = c.post(PATH + "/preview", json=body).json()
    assert (
        c.post(
            PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
        ).status_code
        == 200
    )
    exact_raw = db.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()[0]
    raw = json.loads(exact_raw)
    dest = next(iter(raw["recoveries"][0]["destinations"]))
    raw["plans"][dest]["draft"]["notes"].append("Changed after commit")
    db.execute("update setting set value_json=? where key=?", (json.dumps(raw), topic_day.KEY))
    assert c.get(PATH + "/eligible").status_code == 409
    raw = json.loads(exact_raw)
    source = raw["recoveries"][0]["moves"][0]["source_day"]
    raw["plans"][source]["confirmed_at"] = "2027-01-01T00:00:00+00:00"
    db.execute("update setting set value_json=? where key=?", (json.dumps(raw), topic_day.KEY))
    assert c.get(PATH + "/eligible").status_code == 409
    raw = json.loads(exact_raw)
    raw["recoveries"][0]["moves"][0]["minutes"] += 1
    db.execute("update setting set value_json=? where key=?", (json.dumps(raw), topic_day.KEY))
    assert c.get(PATH + "/eligible").status_code == 409
    with pytest.raises(BackupError):
        create_backup(tmp_path / "jarvis.db", tmp_path / "bad-recovery.zip")
    assert c.delete("/privacy/study_history?confirm=yes").status_code == 200
    assert topic_day._schedule(db).recoveries == [] and topic_day._schedule(db).plans == {}


def test_two_dated_whole_allocations_aggregate_without_duplicate_node(tmp_path, monkeypatch):
    c, db, today, now, source, dest, body, original = fixture(tmp_path, monkeypatch)
    second = source + timedelta(days=1)
    now[0] -= timedelta(days=(today - second).days)
    request = {"day": str(second), "available_minutes": 50, "node_ids": ["day.m1"]}
    draft = c.post("/planner/topic-day", json=request).json()
    saved = c.post(
        SCHEDULE + "/confirm",
        json={
            **request,
            "preview_digest": draft["preview_digest"],
            "expected_revision": draft["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    ).json()
    now[0] += timedelta(days=(today - second).days)
    moves = [
        *body["moves"],
        {
            "source_day": str(second),
            "node_id": "day.m1",
            "source_plan_digest": draft["preview_digest"],
            "destination_day": str(dest),
        },
    ]
    body = {**body, "expected_revision": saved["revision"], "moves": moves}
    p = c.post(PATH + "/preview", json=body).json()
    assert p["ready"] and p["total_moved_minutes"] == 110
    topics = p["destinations"][0]["draft"]["topics"]
    assert len(topics) == 1 and topics[0]["minutes"] == 110
    result = c.post(
        PATH + "/confirm", json={**body, "preview_digest": p["preview_digest"], "confirmed": True}
    )
    assert result.status_code == 200, result.text
    assert len(result.json()["batch"]["moves"]) == 2
    assert c.get(SCHEDULE, params={"day": str(source)}).json()["saved"] == original
    assert c.get(SCHEDULE, params={"day": str(second)}).json()["saved"] == saved["saved"]


def test_ambiguous_raw_requests_and_dirty_transactions_fail_closed(tmp_path, monkeypatch):
    import json

    c, db, _, _, _, dest, body, _ = fixture(tmp_path, monkeypatch)
    headers = {"Content-Type": "application/json"}
    original = json.dumps(body)
    before = db.total_changes
    for raw in (
        original.replace('"owner_uncompleted": true', '"owner_uncompleted": false,"owner_uncompleted": true'),
        original.replace('"capacity_minutes": 180', '"capacity_minutes": NaN'),
        original.replace('"capacity_minutes": 180', '"capacity_minutes": 1e999'),
        original.replace('"capacity_minutes": 180', '"capacity_minutes": ' + "[" * 40 + "0" + "]" * 40),
        original + " " * 70000,
    ):
        r = c.post(PATH + "/preview", content=raw, headers=headers)
        assert r.status_code == 422, r.text
        assert r.headers["cache-control"] == "no-store"
    p = c.post(PATH + "/preview", json=body)
    assert p.status_code == 200 and p.headers["cache-control"] == "no-store"
    confirm = {**body, "preview_digest": p.json()["preview_digest"], "confirmed": True}
    duplicate = json.dumps(confirm).replace('"confirmed": true', '"confirmed": false,"confirmed": true')
    r = c.post(PATH + "/confirm", content=duplicate, headers=headers)
    assert r.status_code == 422 and r.headers["cache-control"] == "no-store"
    assert db.total_changes == before
    assert c.get(SCHEDULE, params={"day": str(dest)}).json()["saved"] is None
    assert c.get(PATH + "/eligible").headers["cache-control"] == "no-store"
    db.execute("begin")
    try:
        for method, path, kwargs in (
            ("GET", "/eligible", {}),
            ("POST", "/preview", {"json": body}),
            ("POST", "/confirm", {"json": confirm}),
        ):
            r = c.request(method, PATH + path, **kwargs)
            assert r.status_code == 503 and r.headers["cache-control"] == "no-store"
        assert db.in_transaction
    finally:
        db.execute("rollback")
