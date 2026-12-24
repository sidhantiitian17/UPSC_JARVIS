from __future__ import annotations

import sqlite3

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.study_backup import create_backup, restore_backup

AUTH = {"Authorization": "Bearer " + "t" * 32}
BASE = "/insights/external-mocks"
CSV = (
    "\ufeffdate,title,score,max_score\r\n"
    '2026-12-01,"Practice, set A",69.20,200\r\n'
    "2026-12-22,Practice set B,-4.5,100\r\n"
    '2026-12-01," Practice, set A ",69.2,200.00\r\n'
)


@pytest.fixture()
def client(tmp_path):
    with TestClient(create_app("t" * 32, data_dir=tmp_path / "data")) as active:
        yield active


def preview(client, csv=CSV):
    return client.post(f"{BASE}/preview", json={"csv": csv}, headers=AUTH)


def save(client, csv=CSV, token=None):
    token = token if token is not None else preview(client, csv).json()["preview_token"]
    return client.post(f"{BASE}/save", json={"csv": csv, "preview_token": token}, headers=AUTH)


def history(client):
    response = client.get(BASE, headers=AUTH)
    assert response.status_code == 200, response.text
    return response.json()["results"]


def test_preview_save_idempotence_and_saved_order(client):
    assert client.get(BASE).status_code == 401
    assert client.post(f"{BASE}/preview", json={"csv": CSV}).status_code == 401
    assert history(client) == []
    draft = preview(client)
    assert draft.status_code == 200, draft.text
    planned = draft.json()
    assert planned["duplicate_count"] == 1
    assert [row["title"] for row in planned["results"]] == ["Practice, set A", "Practice set B"]
    assert planned["results"][0]["score"] == "69.20"
    assert planned["results"][1]["score"] == "-4.50"
    assert history(client) == []

    accepted = save(client, token=planned["preview_token"])
    assert accepted.status_code == 200, accepted.text
    assert accepted.json() == {"inserted_count": 2, "duplicate_count": 1}
    assert [row["title"] for row in history(client)] == ["Practice set B", "Practice, set A"]
    changed_format = "date,title,score,max_score\n2026-12-22,Practice set B,-4.50,100.0\n"
    assert save(client, changed_format).json() == {"inserted_count": 0, "duplicate_count": 1}
    assert len(history(client)) == 2
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from llm_usage").fetchone()[0] == 0
    assert client.get("/gamification/progress", headers=AUTH).json()["xp_total"] == 0


def test_valid_but_changed_preview_refused_atomically(client):
    token = preview(client).json()["preview_token"]
    refusal = save(client, csv=CSV.replace("69.20", "69.25"), token=token)
    assert refusal.status_code == 409
    assert "preview again" in refusal.json()["detail"].lower()
    assert history(client) == []


@pytest.mark.parametrize(
    "bad_row",
    [
        "2026-02-29,Private text,1,2",
        "2026-01-01,Private text,5,2",
        "2026-01-01,Private text,-3,2",
        "2026-01-01,Private text,1,0",
        "2026-01-01,Private text,1e2,200",
        "2026-01-01,Private text,0.001,1",
        "2026-01-01,Private text,NaN,2",
        "2026-01-01,Private text,1,2,extra",
        "2026-01-01,Private\u202etext,1,2",
        '2026-01-01,"Private text,1,2',
        '2026-01-01,"Private\ntext",1,2',
    ],
)
def test_any_invalid_row_rejects_batch_and_never_echoes_raw_text(client, bad_row):
    valid_prefix = "date,title,score,max_score\n2026-01-01,Good one,5,6\n"
    valid_token = preview(client, valid_prefix).json()["preview_token"]
    body = valid_prefix + bad_row + "\n"
    for invalid in (preview(client, body), save(client, body, valid_token)):
        assert invalid.status_code == 422, invalid.text
        assert "Private" not in invalid.text
    assert history(client) == []


def test_unsupported_schema_and_row_cap(client):
    for rejected in (
        "date,title,score\n2026-01-01,Example,1\n",
        "date,title,score,max_score\n",
        "date,title,score,max_score\n" + "2026-01-01,Example,1,2\n" * 101,
        "date,title,score,max_score\n" + "※" * 22_000,
    ):
        assert preview(client, rejected).status_code == 422
    assert history(client) == []


def test_backup_and_scoped_category_deletion(client, tmp_path):
    assert save(client).status_code == 200
    conn = client.app.state.jarvis.conn
    conn.execute("insert into setting(key,value_json) values('unrelated_owner_choice','true')")
    source_db = tmp_path / "data" / "jarvis.db"
    original_csv = tmp_path / "original.csv"
    # CSV already carries BOM + CRLF. Text-mode newline translation on Windows
    # would change CRLF to CRCRLF before this test even exercises deletion.
    original_bytes = CSV.encode("utf-8")
    original_csv.write_bytes(original_bytes)
    backup = tmp_path / "owner-backup.zip"
    create_backup(source_db, backup)
    restored_db = tmp_path / "separate.db"
    restore_backup(backup, restored_db)
    with sqlite3.connect(restored_db) as restored:
        assert restored.execute("select count(*) from external_mock_result").fetchone()[0] == 2

    summary = client.get("/privacy/summary", headers=AUTH).json()
    categories = {category["id"]: category for category in summary["categories"]}
    assert categories["external_mocks"]["count"] == 2
    denied = client.delete("/privacy/external_mocks", headers=AUTH)
    assert denied.status_code >= 400
    assert len(history(client)) == 2
    removed = client.delete("/privacy/external_mocks?confirm=yes", headers=AUTH)
    assert removed.status_code == 200, removed.text
    assert history(client) == []
    assert original_csv.read_bytes() == original_bytes
    assert backup.exists()
    row = conn.execute("select value_json from setting where key='unrelated_owner_choice'").fetchone()
    assert row[0] == "true"


def test_invalid_request_and_oversized_serialized_body_are_redacted(client):
    secret = "synthetic private title"
    response = client.post(
        f"{BASE}/preview", json={"csv": [secret], "unknown": secret}, headers=AUTH
    )
    assert response.status_code == 422
    assert secret not in response.text
    large = ('{"csv":"' + secret * 20_000 + '"}').encode()
    response = client.post(
        f"{BASE}/preview", content=large, headers={**AUTH, "Content-Type": "application/json"}
    )
    assert response.status_code == 413
    assert secret not in response.text
    assert history(client) == []


def test_idempotent_retry_does_not_write_and_limit_is_atomic(client, monkeypatch):
    from jarvis.external_mocks import service

    original = "date,title,score,max_score\n2026-12-22,Existing set,1,2\n"
    assert save(client, original).status_code == 200
    conn = client.app.state.jarvis.conn
    before = conn.total_changes
    assert save(client, original).json() == {"inserted_count": 0, "duplicate_count": 1}
    assert conn.total_changes == before
    monkeypatch.setattr(service, "MAX_SAVED_ROWS", 2)
    token = preview(client).json()["preview_token"]
    response = save(client, token=token)
    assert response.status_code == 409
    assert conn.total_changes == before
    assert [row["title"] for row in history(client)] == ["Existing set"]


def test_version18_migrates_but_old_archive_is_not_silently_imported(tmp_path):
    import hashlib
    import json
    from contextlib import closing
    from zipfile import ZIP_DEFLATED, ZipFile

    from jarvis.db.migrate import connect, latest_version, migrate
    from jarvis.study_backup import BackupError, inspect_backup

    database = tmp_path / "legacy.db"
    with closing(connect(database)) as legacy:
        migrate(legacy, target=18)
        legacy.execute("insert into setting(key,value_json) values('legacy_owner_choice','true')")

    # Independent historical fixture: exact v18 schema, standalone SQLite bytes and
    # format-1 manifest. The modern writer must scrub live v24 authority and cannot
    # legitimately write a v18 database. Do not bypass its scrubber in this test.
    import jarvis.study_backup as backup_module

    snapshot = tmp_path / "legacy-snapshot.db"
    with closing(connect(database)) as source, closing(sqlite3.connect(snapshot)) as copy:
        source.backup(copy)
        assert copy.execute("pragma journal_mode=delete").fetchone()[0] == "delete"
        assert copy.execute("pragma quick_check").fetchall() == [("ok",)]
        assert copy.execute("pragma foreign_key_check").fetchall() == []
        roster = copy.execute("select version,name from schema_migrations order by version").fetchall()
        assert roster == [(m.version, m.name) for m in backup_module.load_migrations()[:18]]
        assert len(roster) == 18
    content = snapshot.read_bytes()
    assert content.startswith(b"SQLite format 3\x00") and content[18:20] == b"\x01\x01"
    archive = tmp_path / "legacy.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, allowZip64=False) as z:
        z.writestr("manifest.json", json.dumps({
            "format_version": 1, "schema_version": 18,
            "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest(),
        }, sort_keys=True))
        z.writestr("jarvis.db", content)
    migrations = backup_module.load_migrations
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(backup_module, "load_migrations", lambda: migrations()[:18])
        assert inspect_backup(archive)["schema_version"] == 18
        # Validate the archived physical schema against its exact historical roster.
        backup_module._validate_snapshot(snapshot, scrubbed=True, schema_version=18)
    with pytest.raises(BackupError, match="schema"):
        inspect_backup(archive)
    destination = tmp_path / "not-restored.db"
    with pytest.raises(BackupError, match="schema"):
        restore_backup(archive, destination)
    assert not destination.exists()

    with closing(connect(database)) as upgraded:
        assert migrate(upgraded) == latest_version()
        assert upgraded.execute("select count(*) from external_mock_result").fetchone()[0] == 0
        row = upgraded.execute("select value_json from setting where key='legacy_owner_choice'").fetchone()
        assert row[0] == "true"


def test_privacy_clear_invalidates_a_previous_preview(client):
    assert save(client).json() == {"inserted_count": 2, "duplicate_count": 1}
    before_clear = preview(client).json()
    assert before_clear["already_saved_count"] == 2
    assert client.delete("/privacy/external_mocks?confirm=yes", headers=AUTH).status_code == 200

    stale_save = save(client, token=before_clear["preview_token"])
    assert stale_save.status_code == 409
    assert "preview again" in stale_save.json()["detail"].lower()
    assert history(client) == []

    refreshed = preview(client).json()
    assert refreshed["already_saved_count"] == 0
    assert refreshed["preview_token"] != before_clear["preview_token"]
    assert save(client, token=refreshed["preview_token"]).status_code == 200


def test_concurrent_identical_import_is_idempotent(client):
    first = preview(client).json()["preview_token"]
    simultaneous = preview(client).json()["preview_token"]
    assert save(client, token=first).json() == {"inserted_count": 2, "duplicate_count": 1}
    assert save(client, token=simultaneous).json() == {"inserted_count": 0, "duplicate_count": 3}
    assert len(history(client)) == 2
