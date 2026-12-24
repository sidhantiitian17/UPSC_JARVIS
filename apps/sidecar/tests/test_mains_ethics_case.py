"""Owner-authored GS4 ethics cases are private reasoning practice, not marks."""

from fastapi.testclient import TestClient

from jarvis import study_backup
from jarvis.app import create_app

PATH = "/mains/ethics-case"
AUTH = {"Authorization": "Bearer " + "x" * 32}
CASE = {
    "prompt": "Fictional public service allocation dilemma.",
    "stakeholders": [{"name": "Applicants", "interest": "Equal access"}],
    "dilemma": "Fairness and urgency",
    "options": [
        {"action": "Queue", "benefits": "Transparent", "harms": "Delay"},
        {"action": "Triage", "benefits": "Urgency", "harms": "Discretion"},
    ],
    "decision": "Apply documented criteria.",
    "tradeoffs": "Record and review exceptions.",
}
REVIEW = {"stakeholders": True, "dilemma": None, "alternatives": False, "tradeoffs": None, "decision": None}
BODY = {
    "record_id": None,
    "revision": None,
    "case": CASE,
    "review": REVIEW,
    "confirm": True,
    "private_use": True,
}


def test_private_ethics_framework_cas_and_clear(tmp_path):
    with TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})) as c:
        assert c.get(PATH).status_code == 401
        assert c.get(PATH, headers=AUTH).json() == {"draft": None}
        for edit in (
            {"confirm": False},
            {"private_use": False},
            {"case": {**CASE, "options": [CASE["options"][0]]}},
            {"case": {**CASE, "options": [CASE["options"][0]] * 2}},
            {"review": {**REVIEW, "decision": 1}},
            {"review": {**REVIEW, "score": 100}},
        ):
            assert c.put(PATH, headers=AUTH, json={**BODY, **edit}).status_code in (400, 422)
        saved = c.put(PATH, headers=AUTH, json=BODY)
        assert saved.status_code == 200
        row = saved.json()
        assert row["case"] == CASE and row["review"] == REVIEW
        assert row["revision"] == 0 and "score" not in row
        assert c.get(PATH, headers=AUTH).json()["draft"] == row
        assert c.put(PATH, headers=AUTH, json=BODY).status_code == 409
        assert c.get("/mains/outlines/ethics", headers=AUTH).json()["draft"] is None
        edit = {**BODY, "record_id": row["record_id"], "revision": row["revision"]}
        revised = c.put(PATH, headers=AUTH, json={**edit, "review": {**REVIEW, "dilemma": True}}).json()
        assert revised["revision"] == 1
        assert (
            c.request(
                "DELETE", PATH, headers=AUTH, json={k: edit[k] for k in ("record_id", "revision", "confirm")}
            ).status_code
            == 409
        )
        conn = c.app.state.jarvis.conn
        for table in ("mains_attempt", "mains_question", "card", "llm_usage"):
            assert conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
        summary = c.get("/privacy/summary", headers=AUTH)
        assert CASE["prompt"] not in summary.text
        assert next(x for x in summary.json()["categories"] if x["id"] == "mains_practice")["count"] == 1
    with TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})) as c:
        assert c.get(PATH, headers=AUTH).json()["draft"] == revised
        legacy = c.put(
            "/mains/outlines/ethics",
            headers=AUTH,
            json={
                "prompt": "Legacy fictional outline",
                "notes": {"decision": "Separate private outline"},
                "record_id": None,
                "revision": None,
                "confirm": True,
                "private_use": True,
            },
        ).json()
        archive = tmp_path / "synthetic-ethics-backup.zip"
        study_backup.create_backup(tmp_path / "jarvis.db", archive)
        restored = tmp_path / "restored"
        restored.mkdir()
        study_backup.restore_backup(archive, restored / "jarvis.db")
        with TestClient(create_app("x" * 32, data_dir=restored, provider_builder=lambda *_: {})) as other:
            assert other.get(PATH, headers=AUTH).json()["draft"] == revised
            assert other.get("/mains/outlines/ethics", headers=AUTH).json()["draft"] == legacy
            summary = other.get("/privacy/summary", headers=AUTH).json()["categories"]
            assert next(x for x in summary if x["id"] == "mains_practice")["count"] == 2
            assert other.delete("/privacy/mains_practice?confirm=yes", headers=AUTH).status_code == 200
            assert other.get(PATH, headers=AUTH).json()["draft"] is None
            assert other.get("/mains/outlines/ethics", headers=AUTH).json()["draft"] is None
        assert (
            c.request(
                "DELETE",
                PATH,
                headers=AUTH,
                json={"record_id": revised["record_id"], "revision": 1, "confirm": True},
            ).status_code
            == 204
        )
        assert c.get("/mains/outlines/ethics", headers=AUTH).json()["draft"] == legacy
        fresh = c.put(PATH, headers=AUTH, json=BODY).json()
        assert fresh["record_id"] != revised["record_id"]
        assert c.delete("/privacy/mains_practice?confirm=yes", headers=AUTH).status_code == 200
        assert c.get(PATH, headers=AUTH).json() == {"draft": None}


def test_ethics_body_limits_strict_json_and_invalid_backup(tmp_path):
    import json

    import pytest

    from jarvis.mains import ethics_case

    with TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})) as c:
        row = c.put(PATH, headers=AUTH, json=BODY).json()
        edit = {**BODY, "record_id": row["record_id"], "revision": row["revision"]}
        deletion = {k: edit[k] for k in ("record_id", "revision", "confirm")}
        headers = {**AUTH, "Content-Type": "application/json"}
        raw_edit = json.dumps(edit)
        raw_delete = json.dumps(deletion)
        conn = c.app.state.jarvis.conn
        initial = conn.execute("select value_json from setting where key=?", (ethics_case.KEY,)).fetchone()[0]
        for method, invalid in (
            ("PUT", " " * (512 * 1024 + 1) + raw_edit),
            ("DELETE", " " * (512 * 1024 + 1) + raw_delete),
            ("PUT", raw_edit.replace('"interest": "Equal access"', '"interest": "A", "interest": "B"')),
            ("DELETE", raw_delete.replace('"confirm": true', '"confirm": false, "confirm": true')),
            ("PUT", "{" + '"deep":' + "[" * 1100 + "0" + "]" * 1100 + "}"),
            ("DELETE", "{" + '"deep":' + "[" * 1100 + "0" + "]" * 1100 + "}"),
            ("PUT", '{"case":NaN}'),
            ("DELETE", '{"confirm":'),
        ):
            result = c.request(method, PATH, headers=headers, content=invalid)
            assert result.status_code == 422, (method, result.status_code)
            assert (
                conn.execute("select value_json from setting where key=?", (ethics_case.KEY,)).fetchone()[0]
                == initial
            )
        assert c.get(PATH, headers=AUTH).json()["draft"] == row
        conn.execute("update setting set value_json=? where key=?", ('{"case":null}', ethics_case.KEY))
        assert c.get(PATH, headers=AUTH).status_code == 409
        archive = tmp_path / "invalid.zip"
        with pytest.raises(study_backup.BackupError, match="invalid private ethics case"):
            study_backup.create_backup(tmp_path / "jarvis.db", archive)
        assert not archive.exists()
        assert c.delete("/privacy/mains_practice?confirm=yes", headers=AUTH).status_code == 200
        assert c.get(PATH, headers=AUTH).json()["draft"] is None
