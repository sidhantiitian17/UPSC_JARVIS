"""Read-only recovery allocation over exact local commitments, synthetic records only."""

import json
from datetime import UTC, datetime, time, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.gate.evidence import SOURCE_TEXT_RESULT

AUTH = {"Authorization": "Bearer " + "x" * 32}
PATH = "/planner/multiday-recovery"
TODAY = datetime(2026, 12, 20, 12).astimezone().date()
NOW = datetime.combine(TODAY, time(12)).astimezone(UTC)
PAST = TODAY - timedelta(days=1)
FUTURE = [TODAY + timedelta(days=i) for i in (1, 2, 3)]


def date_at(day, hour=9):
    return datetime.combine(day, time(hour)).astimezone(UTC).isoformat()


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: NOW)
    return TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}))


def save_plan(conn, day, study=120, rest=0):
    plan = {
        "free_minutes": study + rest,
        "study_minutes": study,
        "blocks": [
            {
                "kind": "study",
                "subject_id": "pre.polity",
                "subject": "Polity",
                "minutes": study,
                "reason": "owner",
            }
        ]
        + (
            [{"kind": "break", "subject_id": None, "subject": None, "minutes": rest, "reason": "rest"}]
            if rest
            else []
        ),
    }
    conn.execute("insert into setting values (?,?)", (f"plan:{day}", json.dumps(plan)))


def session(conn, day, seconds, *, verified=False, cross=False):
    conn.execute(
        "insert or ignore into document(sha256,path,title,page_count,added_at) "
        "values ('synthetic','a','a',1,'x')"
    )
    doc = conn.execute("select id from document").fetchone()[0]
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values (?,?,?,?, 'done')",
        (doc, date_at(day), date_at(day + timedelta(days=1) if cross else day, 10), seconds),
    ).lastrowid
    if verified:
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) "
            "values (?,1,1,100,1,0,0,?,?)",
            (sid, date_at(day, 11), SOURCE_TEXT_RESULT),
        )


def request(client, days=FUTURE, budgets=(80, 40, None), source_days=(PAST,)):
    return client.post(
        PATH,
        headers=AUTH,
        json={
            "missed_days": [str(d) for d in source_days],
            "future_days": [
                {"day": str(day), "capacity_minutes": budget}
                for day, budget in zip(days, budgets, strict=True)
            ],
        },
    )


def test_exact_recorded_gap_and_union_reservations_no_write(client):
    conn = client.app.state.jarvis.conn
    save_plan(conn, PAST, 120)
    session(conn, PAST, 30 * 60, verified=True)
    session(conn, PAST, 15 * 60)
    save_plan(conn, FUTURE[0], 20, 5)
    calendar = {"revision": "a" * 32, "items": []}
    for i, (hour, duration) in enumerate(((9, 20), (9, 30))):
        instant = datetime.fromisoformat(date_at(FUTURE[0], hour))
        calendar["items"].append(
            {
                "title": f"mock {i}",
                "kind": "mock",
                "local_date": instant.date().isoformat(),
                "local_time": instant.strftime("%H:%M"),
                "utc_offset": "+00:00",
                "duration_minutes": duration,
                "id": str(i + 1) * 32,
                "starts_utc": instant.isoformat(),
            }
        )
    conn.execute("insert into setting values ('owner_mock_calendar_v1',?)", (json.dumps(calendar),))
    before = conn.total_changes
    dump = list(conn.iterdump())
    r = request(client)
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["sources"][0]["recorded_focus_seconds"] == 2700
    assert result["sources"][0]["verified_receipt_seconds"] == 1800
    assert result["known_recorded_gap_minutes"] == 75
    first, second, third = result["days"]
    assert first["mock_booked_minutes"] == 30
    assert first["existing_commitment_minutes"] == 25
    assert first["recovery_minutes"] == 25 and first["unallocated_minutes"] == 0
    assert second["recovery_minutes"] == 40
    assert third["capacity_minutes"] is None and third["recovery_minutes"] == 0
    assert result["allocated_recovery_minutes"] == 65 and result["unallocated_recorded_gap_minutes"] == 10
    assert conn.total_changes == before and list(conn.iterdump()) == dump
    assert request(client).json()["preview_digest"] == result["preview_digest"]
    conn.execute(
        "update setting set value_json=replace(value_json,'mock 1','different mock 1') "
        "where key='owner_mock_calendar_v1'"
    )
    assert request(client).json()["preview_digest"] != result["preview_digest"]


def test_unknown_and_zero_not_inferred_or_overbooked(client):
    conn = client.app.state.jarvis.conn
    save_plan(conn, PAST)
    session(conn, PAST, 60 * 60, cross=True)
    r = request(client, budgets=(0, 40, None), source_days=(PAST, PAST - timedelta(days=1))).json()
    assert r["unknown_source_days"] == 2 and r["allocated_recovery_minutes"] == 0
    assert r["sources"][0]["recorded_gap_minutes"] is None
    assert r["days"][0]["unallocated_minutes"] == 0
    assert r["days"][2]["unallocated_minutes"] is None


def test_date_overlap_and_bad_capacity_refused(client):
    for days, budgets, sources in [
        ([FUTURE[0], FUTURE[0]], [60, 60], [PAST]),
        ([TODAY], [60], [PAST]),
        ([FUTURE[0]], [60], [TODAY]),
        ([FUTURE[0]], [False], [PAST]),
        ([FUTURE[0]], [961], [PAST]),
        ([FUTURE[0]], [60], [PAST, PAST]),
    ]:
        assert request(client, days, budgets, sources).status_code == 422


def test_topical_commitment_is_preserved_and_overbooked_days_do_not_allocate(client):
    conn = client.app.state.jarvis.conn
    from jarvis.syllabus.ontology import FlatNode

    client.app.state.jarvis.apply_ontology(
        [
            FlatNode("synthetic-subject", None, "A subject", "subject", "PRE-GS1", 0, None, False, "draft"),
        ]
    )
    body = {"day": str(FUTURE[0]), "available_minutes": 60, "node_ids": ["synthetic-subject"]}
    draft = client.post("/planner/topic-day", headers=AUTH, json=body)
    assert draft.status_code == 200 and draft.json()["status"] == "ready", draft.text
    confirm = client.post(
        "/planner/topic-schedule/confirm",
        headers=AUTH,
        json={
            **body,
            "preview_digest": draft.json()["preview_digest"],
            "expected_revision": draft.json()["schedule_revision"],
            "confirmed": True,
            "replace_existing": False,
        },
    )
    assert confirm.status_code == 200, confirm.text
    save_plan(conn, PAST, 100)
    before = conn.total_changes
    first = request(client, budgets=(40, 100, 0)).json()
    assert first["days"][0]["existing_commitment_minutes"] == 60
    assert first["days"][0]["overbooked_minutes"] == 20
    assert first["days"][0]["recovery_minutes"] == 0
    assert first["days"][1]["recovery_minutes"] == 100
    assert conn.total_changes == before
    assert (
        client.get("/planner/topic-schedule", headers=AUTH, params={"day": str(FUTURE[0])}).json()
        == confirm.json()
    )
    # Ambiguous existing authorities fail closed instead of overwriting either.
    save_plan(conn, FUTURE[0], 25)
    conflict = request(client, budgets=(120, 0, 0)).json()["days"][0]
    assert conflict["existing_commitment_minutes"] is None
    assert conflict["recovery_minutes"] == 0 and conflict["status"] == "unknown"
    conn.execute("update setting set value_json=? where key=?", (b"PRIVATE\xff", f"plan:{FUTURE[0]}"))
    blob_conflict = request(client, budgets=(120, 0, 0))
    assert blob_conflict.status_code == 200, blob_conflict.text
    assert blob_conflict.json()["days"][0]["status"] == "unknown"
    assert "PRIVATE" not in blob_conflict.text


def test_device_local_midnight_union_and_future_recorded_time_are_preserved(client):
    conn = client.app.state.jarvis.conn
    save_plan(conn, PAST, 80)
    state = client.get("/mock-calendar", headers=AUTH).json()
    for i, at in enumerate(
        (
            datetime.combine(FUTURE[0] - timedelta(days=1), time(23, 45)).astimezone(UTC),
            datetime.combine(FUTURE[0], time(0, 30)).astimezone(UTC),
        )
    ):
        saved = client.post(
            "/mock-calendar",
            headers=AUTH,
            json={
                "title": f"Mock {i}",
                "kind": "mock",
                "local_date": at.date().isoformat(),
                "local_time": at.strftime("%H:%M"),
                "utc_offset": "+00:00",
                "duration_minutes": 60 if i == 0 else 30,
                "expected_revision": state["revision"],
            },
        )
        assert saved.status_code == 200, saved.text
        state = saved.json()
    session(conn, FUTURE[1], 25 * 60)
    result = request(client, budgets=(70, 80, 80)).json()
    one, two, three = result["days"]
    assert one["mock_booked_minutes"] == 60 and one["recovery_minutes"] == 0
    assert one["unallocated_minutes"] == 10
    assert two["status"] == "existing_recorded_time" and two["recovery_minutes"] == 0
    assert two["recorded_focus_seconds"] == 1500
    assert three["recovery_minutes"] == 80
    assert result["allocated_recovery_minutes"] == 80


@pytest.mark.parametrize("payload", [b"PRIVATE\xff", b'{"free_minutes":0,"study_minutes":0,"blocks":[]}'])
def test_blob_commitment_unknown_without_payload(client, payload):
    conn = client.app.state.jarvis.conn
    conn.execute("insert into setting values (?,?)", (f"plan:{PAST}", payload))
    result = request(client)
    assert result.status_code == 200, result.text
    assert result.json()["sources"][0]["commitment_kind"] == "unreadable"
    assert result.json()["unknown_source_days"] == 1
    assert "PRIVATE" not in result.text


@pytest.mark.parametrize("seconds,end_hour", [(100, 8), (3601, 10)])
def test_impossible_focus_refuses_gap_and_verified_credit(client, seconds, end_hour):
    conn = client.app.state.jarvis.conn
    save_plan(conn, PAST)
    other = PAST - timedelta(days=1)
    save_plan(conn, other, 60)
    session(conn, PAST, seconds, verified=True)
    conn.execute("update study_session set ended_at=?", (date_at(PAST, end_hour),))
    result = request(client, source_days=(other, PAST)).json()
    assert result["sources"][0]["recorded_gap_minutes"] == 60
    assert result["sources"][1]["recorded_focus_seconds"] is None
    assert result["sources"][1]["verified_receipt_seconds"] is None
    assert result["sources"][1]["recorded_gap_minutes"] is None
    assert result["known_recorded_gap_minutes"] == 60
