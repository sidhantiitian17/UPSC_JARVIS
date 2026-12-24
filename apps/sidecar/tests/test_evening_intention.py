"""Local-time and storage boundary for the evening intention handoff."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.study_backup import create_backup, restore_backup

TOKEN = "t" * 32
AUTH = {"Authorization": "Bearer " + TOKEN}
URL = "/planner/intention"
TODAY = "2026-12-24"
TOMORROW = "2026-12-25"


@pytest.fixture
def handoff(tmp_path, monkeypatch):
    day = [datetime(2026, 12, 24, 23, 59).astimezone()]
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: day[0])
    app = create_app(TOKEN, data_dir=tmp_path / "study")
    db = app.state.jarvis.conn
    db.execute("insert into syllabus_node(id,title,kind) values ('pre.leaf','Other','topic')")
    return TestClient(app, headers=AUTH), db, day, tmp_path / "study"


def request_body(**changes):
    return {
        "target_date": TOMORROW,
        "available_minutes": 90,
        "subject_id": "gs2.polity",
        "expected_revision": None,
        **changes,
    }


def test_saves_reopens_and_hands_off_only_on_the_target_day(handoff):
    client, db, day, path = handoff
    before = db.total_changes
    snapshot = client.get(URL).json()
    assert {k: v for k, v in snapshot.items() if k != "subjects"} == {
        "local_date": TODAY,
        "tomorrow_date": TOMORROW,
        "today": None,
        "tomorrow": None,
    }
    assert {"id": "gs2.polity", "title": "Constitution and Polity"} in snapshot["subjects"]
    assert not any(subject["id"] == "pre.leaf" for subject in snapshot["subjects"])
    assert db.total_changes == before
    saved = client.put(URL, json=request_body())
    assert saved.status_code == 200
    after_save = db.total_changes
    assert after_save == before + 1
    data = saved.json()["tomorrow"]
    assert data["subject_title"] == "Constitution and Polity"
    assert data["available_minutes"] == 90
    assert client.get(URL).json()["today"] is None
    assert client.put(URL, json=request_body(expected_revision=data["revision"])).json() == saved.json()
    assert db.total_changes == after_save
    day[0] = datetime(2026, 12, 25, 0, 1).astimezone()
    other = TestClient(create_app(TOKEN, data_dir=path), headers=AUTH)
    assert other.get(URL).json()["today"] == data
    assert other.get("/planner/status").json()["committed_today"] is None
    assert not db.execute("select 1 from setting where key like 'plan:%'").fetchone()
    assert not db.execute("select 1 from study_session").fetchone()
    assert not db.execute("select 1 from review_log").fetchone()
    day[0] = datetime(2026, 12, 26, 0, 1).astimezone()
    assert other.get(URL).json()["today"] is None
    assert other.get(URL).json()["tomorrow"] is None
    assert db.total_changes == after_save


def test_exact_revision_clear_and_date_race(handoff):
    client, db, day, _ = handoff
    first = client.put(URL, json=request_body()).json()["tomorrow"]
    assert client.put(URL, json=request_body(available_minutes=120)).status_code == 409
    newer = client.put(
        URL,
        json=request_body(
            expected_revision=first["revision"],
            available_minutes=120,
        ),
    ).json()["tomorrow"]
    assert newer["revision"] != first["revision"]
    assert (
        client.post(
            URL + "/clear",
            json={
                "target_date": TOMORROW,
                "expected_revision": first["revision"],
                "local_date": TODAY,
            },
        ).status_code
        == 409
    )
    day[0] = datetime(2026, 12, 25, 0, 1).astimezone()
    assert client.put(URL, json=request_body(expected_revision=newer["revision"])).status_code == 409
    assert client.get(URL).json()["today"] == newer
    assert (
        client.post(
            URL + "/clear",
            json={
                "target_date": TOMORROW,
                "expected_revision": newer["revision"],
                "local_date": TODAY,
            },
        ).status_code
        == 409
    )
    assert (
        client.post(
            URL + "/clear",
            json={
                "target_date": TOMORROW,
                "expected_revision": newer["revision"],
                "local_date": TOMORROW,
            },
        ).json()["today"]
        is None
    )
    assert not db.execute("select 1 from setting where key='planner_intentions'").fetchone()


@pytest.mark.parametrize(
    "change",
    [
        {"available_minutes": 59},
        {"available_minutes": 61},
        {"available_minutes": 961},
        {"available_minutes": "90"},
        {"available_minutes": True},
        {"subject_id": "pre.leaf"},
        {"subject_id": "Any private text"},
        {"comment": "arbitrary"},
    ],
)
def test_rejects_unbounded_or_unrecognized_input_without_a_write(handoff, change):
    client, db, _, _ = handoff
    before = db.total_changes
    assert client.put(URL, json=request_body(**change)).status_code == 422
    assert db.total_changes == before


def test_backup_and_privacy_delete_leave_normal_plans_alone(handoff, tmp_path):
    client, db, day, path = handoff
    saved = client.put(URL, json=request_body()).json()["tomorrow"]
    db.execute("insert into setting(key, value_json) values ('plan:2026-12-24', '{}')")
    before = client.get("/privacy/summary").json()
    assert any(item["id"] == "study_history" and item["count"] == 1 for item in before["categories"])
    archive = tmp_path / "evening.zip"
    create_backup(path / "jarvis.db", archive)
    restored = tmp_path / "restored"
    restored.mkdir()
    restore_backup(archive, restored / "jarvis.db")
    day[0] = datetime(2026, 12, 25, 0, 1).astimezone()
    recovered = TestClient(create_app(TOKEN, data_dir=restored), headers=AUTH)
    assert recovered.get(URL).json()["today"] == saved
    day[0] = datetime(2026, 12, 26, 0, 1).astimezone()
    assert recovered.get(URL).json()["today"] is None
    expired_inventory = recovered.get("/privacy/summary").json()["categories"]
    assert next(item["count"] for item in expired_inventory if item["id"] == "study_history") == 1
    assert recovered.delete("/privacy/study_history?confirm=yes").status_code == 200
    expired_inventory = recovered.get("/privacy/summary").json()["categories"]
    assert next(item["count"] for item in expired_inventory if item["id"] == "study_history") == 0
    assert recovered.app.state.jarvis.conn.execute(
        "select 1 from setting where key='plan:2026-12-24'"
    ).fetchone()
    assert client.delete("/privacy/study_history?confirm=yes").status_code == 200
    assert client.get(URL).json()["today"] is None
    assert db.execute("select 1 from setting where key='plan:2026-12-24'").fetchone()


def test_needs_token_and_handles_removed_subject(handoff):
    client, db, _, _ = handoff
    assert TestClient(client.app).get(URL).status_code == 401
    saved = client.put(URL, json=request_body()).json()["tomorrow"]
    db.execute("update syllabus_node set kind='topic' where id='gs2.polity'")
    assert client.get(URL).json()["tomorrow"] == {**saved, "subject_title": None}
    assert client.put(URL, json=request_body(expected_revision=saved["revision"])).status_code == 422


def test_next_intention_keeps_todays_record_and_bounds_stale_history(handoff):
    client, db, day, _ = handoff
    yesterday = client.put(URL, json=request_body()).json()["tomorrow"]
    day[0] = datetime(2026, 12, 25, 23, 59).astimezone()
    next_day = "2026-12-26"
    rec = client.put(URL, json=request_body(target_date=next_day, available_minutes=150)).json()
    assert rec["today"] == yesterday
    assert rec["tomorrow"]["available_minutes"] == 150
    day[0] = datetime(2026, 12, 26, 0, 1).astimezone()
    rec = client.put(URL, json=request_body(target_date="2026-12-27", available_minutes=60)).json()
    assert rec["today"]["target_date"] == next_day
    record = db.execute("select value_json from setting where key='planner_intentions'").fetchone()
    assert TOMORROW not in record["value_json"]
    assert rec["tomorrow"]["available_minutes"] == 60
