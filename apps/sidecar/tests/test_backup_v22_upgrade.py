"""Synthetic exact v22 archive, preserved objective evidence and no inferred cycle binding."""

import hashlib
import json
import sqlite3
from contextlib import closing

import pytest

from jarvis.db.migrate import current_version, latest_version, migrate
from jarvis.study_backup import BackupError, inspect_backup, restore_backup
from tests.test_study_backup import repack


def archive22(tmp_path, mutation=None):
    source = tmp_path / "old.db"
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        migrate(conn, target=22)
        conn.execute("insert into question(id,kind,source,stem,created_at) values(1,'mcq','pyq','q','x')")
        conn.execute("insert into card(id,question_id,due,state_json,created_at) values(1,1,'x','{}','x')")
        conn.execute("insert into review_log(id,card_id,rating,reviewed_at) values(1,1,3,'2026-12-24')")
        conn.execute("insert into review_objective_evidence values(1,'2026-12-24T00:00:00Z',1,86400)")
        conn.execute("insert into review_generation_exposure values(1,?)", ("a" * 64,))
        if mutation == "forged-binding":
            migrate(conn, target=23)
        if mutation == "excluded":
            conn.execute("insert into setting values('review_pending_answer:1','{}')")
    raw = source.read_bytes()
    archive = tmp_path / "v22.zip"
    repack(
        archive,
        **{
            "manifest.json": json.dumps(
                {
                    "format_version": 1,
                    "schema_version": 22,
                    "bytes": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                }
            ).encode(),
            "jarvis.db": raw,
        },
    )
    return archive, source


def test_v22_upgrade_preserves_objective_and_exposure(tmp_path):
    archive, source = archive22(tmp_path)
    original = archive.read_bytes()
    target = tmp_path / "new.db"
    preview = inspect_backup(archive)
    assert preview["schema_version"] == 22
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, target)
    assert not target.exists()
    restore_backup(archive, target, preview=preview, upgrade=(22, latest_version()))
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(target)) as restored:
        for table in ("review_log", "review_objective_evidence", "review_generation_exposure"):
            assert (
                restored.execute(f"select * from {table}").fetchall()
                == old.execute(f"select * from {table}").fetchall()
            )
        assert current_version(restored) == latest_version()
        assert restored.execute("select count(*) from review_cycle_binding").fetchone()[0] == 0
    assert archive.read_bytes() == original


@pytest.mark.parametrize("mutation", ["forged-binding", "excluded"])
def test_v22_rejects_inexact_or_pending(tmp_path, mutation):
    archive, _ = archive22(tmp_path, mutation)
    target = tmp_path / "no.db"
    with pytest.raises(BackupError):
        restore_backup(archive, target, upgrade=(22, latest_version()))
    assert not target.exists()


def test_wrong_upgrade_flag_and_changed_target_roster_refused(tmp_path, monkeypatch):
    from dataclasses import replace

    from jarvis import study_backup

    archive, _ = archive22(tmp_path)
    target = tmp_path / "no.db"
    with pytest.raises(BackupError):
        restore_backup(archive, target, upgrade=(21, latest_version()))
    with pytest.raises(BackupError, match="approval"):
        restore_backup(archive, target, upgrade=(21, latest_version()))
    migrations = study_backup.load_migrations()
    migrations[-1] = replace(migrations[-1], up=[*migrations[-1].up, "select 1"])
    monkeypatch.setattr(study_backup, "load_migrations", lambda: migrations)
    with pytest.raises(BackupError, match="schema version"):
        restore_backup(archive, target, upgrade=(22, latest_version()))
    assert not target.exists()
