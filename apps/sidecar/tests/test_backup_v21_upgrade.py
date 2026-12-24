"""Prior genuine schema fixture; no live study data, only isolated copy migration."""

import hashlib
import json
import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import current_version, latest_version, migrate
from jarvis.study_backup import BackupError, inspect_backup, restore_backup
from tests.test_desktop_backup import AUTHORIZED, CAPABILITY
from tests.test_gate import TOKEN
from tests.test_study_backup import contents, make_manifest, repack


def old_archive(tmp_path, mutation=None):
    db = tmp_path / "v21.db"
    with closing(sqlite3.connect(db, isolation_level=None)) as conn:
        migrate(conn, target=21)
        conn.execute(
            "insert into question(id,kind,source,stem,created_at) "
            "values (1,'mcq','pyq','Synthetic question','2026-12-01')"
        )
        conn.execute(
            "insert into card(id,question_id,due,state_json,created_at) "
            "values (1,1,'2026-12-01','{}','2026-12-01')"
        )
        conn.execute("insert into review_log(id,card_id,rating,reviewed_at) values (1,1,4,'2026-12-01')")
        conn.execute("insert into setting values ('focus_minutes','25')")
        if mutation == "extra-table":
            conn.execute("create table forged_objective(correct integer)")
        elif mutation == "history-name":
            conn.execute("update schema_migrations set name='wrong' where version=21")
        elif mutation == "foreign-key":
            conn.execute("update card set question_id=999")
        elif mutation == "forged-v22":
            migrate(conn, target=22)
        elif mutation == "excluded":
            conn.execute("insert into setting values ('study_coach_route','{}')")
        elif mutation == "pending":
            conn.execute("insert into setting values ('review_pending_answer:1','{}')")
    payload = db.read_bytes()
    manifest = {
        "format_version": 1,
        "schema_version": 20 if mutation == "older" else 21,
        "bytes": len(payload),
        "sha256": hashlib.sha256(payload).hexdigest(),
    }
    archive = tmp_path / "prior.zip"
    repack(archive, **{"manifest.json": json.dumps(manifest).encode(), "jarvis.db": payload})
    return archive, db


def new_tables(conn):
    return {r[0] for r in conn.execute("select name from sqlite_schema where type='table'")}


def test_exact_v21_archive_requires_explicit_upgrade_and_preserves_legacy_review(tmp_path):
    archive, source = old_archive(tmp_path)
    old_bytes, archive_bytes = source.read_bytes(), archive.read_bytes()
    preview = inspect_backup(archive)
    assert preview["schema_version"] == 21
    target = tmp_path / "new.db"
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, target)
    assert not target.exists()
    restore_backup(archive, target, preview=preview, upgrade=(21, latest_version()))
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(target)) as restored:
        assert current_version(restored) == latest_version()
        assert restored.execute("select id,card_id,rating,reviewed_at from review_log").fetchall() == [
            (1, 1, 4, "2026-12-01")
        ]
        gained = new_tables(restored) - new_tables(old)
        assert {"review_objective_evidence", "review_generation_exposure", "review_cycle_binding"} <= gained
        for table in gained:
            assert restored.execute(f"select count(*) from {table}").fetchone()[0] == 0
        assert restored.execute("pragma foreign_key_check").fetchall() == []
    assert source.read_bytes() == old_bytes and archive.read_bytes() == archive_bytes


@pytest.mark.parametrize(
    "fault", ["extra-table", "history-name", "foreign-key", "forged-v22", "excluded", "pending", "older"]
)
def test_refuses_wrong_previous_schema_or_excluded_authority(tmp_path, fault):
    archive, _ = old_archive(tmp_path, fault)
    target = tmp_path / "refuse.db"
    with pytest.raises(BackupError):
        restore_backup(archive, target, upgrade=(21, latest_version()))
    assert not target.exists()
    assert not list(tmp_path.glob(".jarvis-backup-*"))


def test_native_api_opt_in_is_bound_to_preview_and_never_changes_live_profile(tmp_path):
    archive, _ = old_archive(tmp_path)
    live = tmp_path / "live"
    with TestClient(
        create_app(TOKEN, data_dir=live, backup_token=CAPABILITY, provider_builder=lambda *_: {})
    ) as client:
        conn = client.app.state.jarvis.conn
        conn.execute("insert into setting values ('focus_minutes','45')")
        preview = client.post("/privacy/backup/inspect", headers=AUTHORIZED, json={"archive": str(archive)})
        assert preview.status_code == 200
        inside = live / "forbidden.db"
        assert (
            client.post(
                "/privacy/backup/restore",
                headers=AUTHORIZED,
                json={
                    "archive": str(archive),
                    "output": str(inside),
                    "preview": preview.json(),
                    "approve_upgrade": True,
                },
            ).status_code
            == 422
        )
        assert not inside.exists()
        body = {"archive": str(archive), "output": str(tmp_path / "new.db"), "preview": preview.json()}
        assert client.post("/privacy/backup/restore", headers=AUTHORIZED, json=body).status_code == 422
        assert (
            client.post(
                "/privacy/backup/restore", headers=AUTHORIZED, json={**body, "upgrade_schema_21_to_25": True}
            ).status_code
            == 422
        )
        assert not (tmp_path / "new.db").exists()
        assert (
            client.post(
                "/privacy/backup/restore", headers=AUTHORIZED, json={**body, "approve_upgrade": True}
            ).status_code
            == 200
        )
        assert conn.execute("select value_json from setting where key='focus_minutes'").fetchone()[0] == "45"
        assert conn.execute("select count(*) from review_log").fetchone()[0] == 0
        assert conn.execute("select max(version) from schema_migrations").fetchone()[0] == latest_version()


def test_changed_preview_and_migration_failure_do_not_publish(tmp_path, monkeypatch):
    archive, _ = old_archive(tmp_path)
    preview = inspect_backup(archive)
    layers = contents(archive)
    layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"]) + b" "
    repack(archive, **layers)
    target = tmp_path / "new.db"
    with pytest.raises(BackupError, match="preview"):
        restore_backup(archive, target, preview=preview, upgrade=(21, latest_version()))
    assert not target.exists()
    from jarvis import study_backup

    original = study_backup.migrate

    def fail_copy(conn, target=None):
        if target == 22 and conn.execute("pragma database_list").fetchone()[2]:
            raise ValueError("synthetic migration failure")
        return original(conn, target)

    monkeypatch.setattr(study_backup, "migrate", fail_copy)
    with pytest.raises(BackupError, match="upgrade"):
        restore_backup(archive, target, upgrade=(21, latest_version()))
    assert not target.exists()
    assert not list(tmp_path.glob(".jarvis-backup-*"))


def test_cli_explicit_upgrade_flag(tmp_path):
    from jarvis.study_backup import main

    archive, _ = old_archive(tmp_path)
    output = tmp_path / "cli-new.db"
    args = ["restore", "--archive", str(archive), "--output", str(output)]
    assert main(args) == 2
    assert not output.exists()
    with pytest.raises(SystemExit):
        main([*args, "--upgrade-v21"])
    assert not output.exists()
    assert main([*args, "--upgrade-from", "21", "--upgrade-to", str(latest_version())]) == 0
    with closing(sqlite3.connect(output)) as conn:
        assert conn.execute("select count(*) from review_objective_evidence").fetchone()[0] == 0
        assert conn.execute("select count(*) from review_generation_exposure").fetchone()[0] == 0


def test_changed_local_prefix_refuses_previous_archive(tmp_path, monkeypatch):
    from dataclasses import replace

    from jarvis import study_backup

    archive, _ = old_archive(tmp_path)
    migrations = study_backup.load_migrations()
    migrations[0] = replace(migrations[0], up=[*migrations[0].up, "select 1"])
    monkeypatch.setattr(study_backup, "load_migrations", lambda: migrations)
    output = tmp_path / "refused.db"
    with pytest.raises(BackupError, match="schema version"):
        restore_backup(archive, output, upgrade=(21, latest_version()))
    assert not output.exists()
