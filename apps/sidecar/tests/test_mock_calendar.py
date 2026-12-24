from contextlib import closing

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import connect
from jarvis.planner.mock_calendar import load
from jarvis.study_backup import create_backup, restore_backup

H = {"Authorization": "Bearer " + "t" * 32}
URL = "/mock-calendar"
VALUE = {
    "title": " Polity test ",
    "kind": "mock",
    "local_date": "2027-01-02",
    "local_time": "09:15",
    "utc_offset": "+05:30",
    "duration_minutes": 90,
}


def create_service(tmp_path):
    return create_app("t" * 32, data_dir=tmp_path, provider_builder=lambda *_a: {})


def test_calendar_lifecycle_and_restart(tmp_path):
    app = create_service(tmp_path)
    with TestClient(app, headers=H) as c:
        assert TestClient(app).get(URL).status_code == 401
        initial = c.get(URL).json()
        request = {**VALUE, "expected_revision": initial["revision"]}
        result = c.post(URL, json=request)
        assert result.status_code == 200, result.text
        state = result.json()
        event = state["items"][0]
        assert event["title"] == "Polity test"
        assert event["starts_utc"] == "2027-01-02T03:45:00+00:00"
        assert c.post(URL, json=request).status_code == 409
        assert (
            c.post(
                URL,
                json={
                    **VALUE,
                    "title": "POLITY TEST",
                    "local_time": "03:45",
                    "utc_offset": "+00:00",
                    "expected_revision": state["revision"],
                },
            ).status_code
            == 409
        )
        assert (
            c.put(
                f"{URL}/{event['id']}",
                json={
                    **VALUE,
                    "duration_minutes": 120,
                    "expected_revision": state["revision"],
                },
            ).status_code
            == 200
        )
    with TestClient(create_service(tmp_path), headers=H) as c:
        state = c.get(URL).json()
        assert state["items"][0]["duration_minutes"] == 120
        rev = state["revision"]
        route = f"{URL}/{state['items'][0]['id']}"
        assert (
            c.request("DELETE", route, json={"expected_revision": rev, "confirmed": False}).status_code == 422
        )
        assert (
            c.request("DELETE", route, json={"expected_revision": rev, "confirmed": True}).status_code == 200
        )
        assert c.get(URL).json()["items"] == []


def test_invalid_and_privacy_clear_stale(tmp_path):
    app = create_service(tmp_path)
    with TestClient(app, headers=H) as c:
        initial = c.get(URL).json()
        for invalid in [
            {"local_date": "2027-02-30"},
            {"utc_offset": "+15:00"},
            {"local_time": "24:00"},
            {"duration_minutes": 0},
            {"title": "x" * 121},
            {"score": 90},
        ]:
            assert (
                c.post(URL, json={**VALUE, **invalid, "expected_revision": initial["revision"]}).status_code
                == 422
            )
        assert c.post(URL, json={**VALUE, "expected_revision": initial["revision"]}).status_code == 200
        before = c.get(URL).json()
        archive, restored = tmp_path / "preserved.zip", tmp_path / "restored.db"
        create_backup(tmp_path / "jarvis.db", archive)
        restore_backup(archive, restored)
        with closing(connect(restored)) as copied:
            assert load(copied).model_dump() == before
        categories = c.get("/privacy/summary").json()["categories"]
        assert next(item for item in categories if item["id"] == "study_history")["count"] >= 1
        assert c.delete("/privacy/study_history").status_code == 422
        assert c.delete("/privacy/study_history?confirm=yes").status_code == 200
        assert c.get(URL).json()["items"] == []
        assert c.post(URL, json={**VALUE, "expected_revision": before["revision"]}).status_code == 409
