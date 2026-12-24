# ruff: noqa: F811 -- imported pytest fixture is requested by argument name
import hashlib
import json
import sqlite3
from datetime import timedelta
from zipfile import ZIP_DEFLATED, ZipFile

import pytest

from jarvis.db.migrate import connect, load_migrations, migrate, transaction
from jarvis.privacy.service import delete_category, summary
from jarvis.pyq import practice, three_pass
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_pyq_sources import QID, app_and_client  # noqa: F401,F811
from tests.test_pyq_three_pass import setup_source_plan

NOTE = "Synthetic private three-pass analysis"


def analyzed(client):
    conn, plan, at = setup_source_plan(client)
    opened = three_pass.open_pass(conn, plan["plan_id"], plan["version"], 2, at=at + timedelta(seconds=1))
    attempt = opened["attempt"]["attempt_id"]
    with transaction(conn):
        practice._finish_locked(conn, attempt, "a", at + timedelta(seconds=2))
    second = three_pass.get(conn, QID, at=at + timedelta(seconds=3))
    three_pass.confirm_analysis(
        conn, plan["plan_id"], second["version"], attempt, NOTE, 0, at=at + timedelta(seconds=4)
    )
    return conn


def test_three_pass_privacy_counts_and_history_cascades(app_and_client):
    client, _ = app_and_client
    conn = analyzed(client)
    categories = {item["id"]: item for item in summary(conn, None, None, None)["categories"]}
    history = categories["study_history"]
    assert history["count"] == 3  # two receipts and one plan
    assert "three-pass" in history["description"].lower()
    assert "three-pass" in categories["library"]["warning"].lower()
    assert NOTE not in str(categories)
    delete_category(conn, "study_history")
    assert conn.execute("select count(*) from pyq_three_pass").fetchone()[0] == 0
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 0
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 1
    assert conn.execute("select count(*) from document").fetchone()[0] == 1


def test_library_deletion_keeps_pyq_attempts_but_removes_linked_plan(app_and_client):
    client, _ = app_and_client
    conn = analyzed(client)
    delete_category(conn, "library")
    assert conn.execute("select count(*) from pyq_three_pass").fetchone()[0] == 0
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 2
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 1


def test_current_archive_roundtrip_exact_plan_and_v16_refusal(app_and_client, tmp_path):
    client, _ = app_and_client
    conn = analyzed(client)
    row = tuple(conn.execute("select * from pyq_three_pass").fetchone())
    assert NOTE in row
    source = tmp_path / "data" / "jarvis.db"
    archive = tmp_path / "current.zip"
    create_backup(source, archive)
    preview = inspect_backup(archive)
    assert preview["schema_version"] == len(load_migrations())
    restored = tmp_path / "restored.db"
    restore_backup(archive, restored, preview=preview)
    with sqlite3.connect(restored) as db:
        assert db.execute("select * from pyq_three_pass").fetchone() == row
        assert db.execute("pragma foreign_key_check").fetchall() == []
    assert tuple(conn.execute("select * from pyq_three_pass").fetchone()) == row
    older = tmp_path / "v16.db"
    with connect(older) as db:
        migrate(db, target=16)
        db.execute("insert into setting values ('focus_minutes','35')")
        db.execute("pragma journal_mode=delete")
    payload = older.read_bytes()
    v16 = tmp_path / "v16.zip"
    with ZipFile(v16, "w", compression=ZIP_DEFLATED) as z:
        z.writestr(
            "manifest.json",
            json.dumps(
                {
                    "format_version": 1,
                    "schema_version": 16,
                    "bytes": len(payload),
                    "sha256": hashlib.sha256(payload).hexdigest(),
                }
            ),
        )
        z.writestr("jarvis.db", payload)
    rejected = tmp_path / "rejected.db"
    with pytest.raises(BackupError, match="schema version"):
        inspect_backup(v16)
    with pytest.raises(BackupError, match="schema version"):
        restore_backup(v16, rejected)
    assert not rejected.exists()
    assert older.read_bytes() == payload


def test_library_wipe_preserves_baseline_only_plan(app_and_client):
    from tests.test_pyq_three_pass import T0, baseline

    client, _ = app_and_client
    conn, initial = baseline(client)
    created = three_pass.enroll(conn, initial, at=T0 + timedelta(seconds=6))
    delete_category(conn, "library")
    row = conn.execute("select id,source_chunk_id,analysis_note from pyq_three_pass").fetchone()
    assert row["id"] == created["plan_id"]
    assert row["source_chunk_id"] is None and row["analysis_note"] is None
    delete_category(conn, "study_history")
    assert conn.execute("select count(*) from pyq_three_pass").fetchone()[0] == 0
