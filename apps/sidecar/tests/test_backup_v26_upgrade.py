"""Schema26 compatibility: prior exact archives, no inferred timed artifacts."""

import sqlite3
from contextlib import closing

import pytest

from jarvis.db.migrate import latest_version
from jarvis.study_backup import BackupError, inspect_backup, main, restore_backup
from tests.test_backup_v24_upgrade import pack_raw, populate_source
from tests.test_backup_v25_upgrade import clear_authority, seed_paper


def test_exact_v25_requires_new_target_and_preserves_gs_history(tmp_path):
    source, archive, output = [tmp_path / name for name in ("v25.db", "prior.zip", "new.db")]
    populate_source(source, 25)
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        clear_authority(conn)
        seed_paper(conn, status="recovered")
    pack_raw(source, archive, 25)
    original = source.read_bytes(), archive.read_bytes()
    preview = inspect_backup(archive)
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, output)
    args = ["restore", "--archive", str(archive), "--output", str(output)]
    with pytest.raises(SystemExit):
        main([*args, "--upgrade-v24-to-v25"])
    assert not output.exists()
    with pytest.raises(BackupError, match="approval"):
        restore_backup(archive, output, upgrade=(24, latest_version()))
    restore_backup(archive, output, preview=preview, upgrade=(25, latest_version()))
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(output)) as new:
        assert new.execute("select max(version) from schema_migrations").fetchone() == (latest_version(),)
        for table in (
            "mains_full_paper",
            "mains_full_paper_slot",
            "ca_edition_binding",
            "review_cycle_binding",
        ):
            assert (
                new.execute(f"select * from {table}").fetchall()
                == old.execute(f"select * from {table}").fetchall()
            )
        for table in ("mains_non_gs_paper", "mains_non_gs_paper_slot"):
            assert new.execute(f"select * from {table}").fetchall() == []
    assert (source.read_bytes(), archive.read_bytes()) == original


def seed_non_gs(conn, paper="a" * 32, status="timed"):
    from jarvis.mains.non_gs_paper_artifact import PreviewIn, manifest_json, preview

    model = PreviewIn.model_validate(
        {
            "manifest": {
                "paper": "qualifying-hindi",
                "year": 2025,
                "source_locator": "Owner label",
                "owner_reviewed": True,
                "has_within_group_alternatives": False,
                "groups": [
                    {
                        "group_id": "Q1",
                        "section": None,
                        "selected": True,
                        "parts": [{"part_id": "a", "marks": 150}, {"part_id": "b", "marks": 150}],
                    }
                ],
            },
            "prompts": [
                {"group_id": "Q1", "part_id": part, "prompt": f"Invented {part}", "media_locator": None}
                for part in ("a", "b")
            ],
            "media_available": True,
        }
    )
    receipt = preview(model)
    finish_ms, finish_kind = (190, "recovered") if status == "finished" else (None, None)
    conn.execute(
        "insert into mains_non_gs_paper values(?,?,3,100,10800100,?,?,?,?)",
        (paper, status, finish_ms, finish_kind, manifest_json(receipt.manifest), receipt.preview_digest),
    )
    for row in receipt.slots:
        conn.execute(
            "insert into mains_non_gs_paper_slot(paper_id,slot_index,group_id,part_id,marks,prompt,"
            "media_locator,snapshot_hash,answer,skipped) values(?,?,?,?,?,?,?,?,?,?)",
            (
                paper,
                row.slot_index,
                row.group_id,
                row.part_id,
                row.marks,
                row.prompt,
                row.media_locator,
                row.snapshot_hash,
                "Private draft",
                int(row.slot_index == 1),
            ),
        )


def test_non_gs_snapshot_normalizes_only_live_timing(tmp_path):
    from jarvis.study_backup import create_backup

    source, archive, output = [tmp_path / name for name in ("current.db", "backup.zip", "new.db")]
    populate_source(source, latest_version())
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        seed_non_gs(conn)
        seed_non_gs(conn, "b" * 32, status="finished")
        seed_paper(conn, "c" * 32, status="finished")
    original = source.read_bytes()
    create_backup(source, archive)
    raw_zip = archive.read_bytes()
    restore_backup(archive, output)
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(output)) as new:
        assert new.execute(
            "select status,revision,started_ms,deadline_ms,finished_ms,finish_kind "
            "from mains_non_gs_paper where id=?",
            ("a" * 32,),
        ).fetchone() == ("recovered", 4, 100, 10800100, None, None)
        assert (
            new.execute("select * from mains_non_gs_paper where id=?", ("b" * 32,)).fetchone()
            == old.execute("select * from mains_non_gs_paper where id=?", ("b" * 32,)).fetchone()
        )
        for table in (
            "mains_non_gs_paper_slot",
            "mains_full_paper",
            "mains_full_paper_slot",
            "review_cycle_binding",
        ):
            assert (
                new.execute(f"select * from {table}").fetchall()
                == old.execute(f"select * from {table}").fetchall()
            )
    assert source.read_bytes() == original
    assert archive.read_bytes() == raw_zip


@pytest.mark.parametrize(
    "fault", ["timed", "missing", "tampered", "manifest", "digest", "overlap", "malformed-set", "overflow"]
)
def test_non_gs_backup_and_restore_refuse_invalid_authority(tmp_path, fault):
    from jarvis.study_backup import create_backup

    source, archive, output = [tmp_path / name for name in ("current.db", "backup.zip", "new.db")]
    populate_source(source, latest_version())
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        clear_authority(conn)
        seed_non_gs(conn)
        if fault not in ("timed", "overflow"):
            conn.execute("update mains_non_gs_paper set status='recovered'")
        if fault == "missing":
            conn.execute("delete from mains_non_gs_paper_slot where slot_index=1")
        elif fault == "tampered":
            conn.execute("update mains_non_gs_paper_slot set prompt='Changed' where slot_index=1")
        elif fault == "manifest":
            conn.execute("update mains_non_gs_paper set manifest_json=manifest_json||' '")
        elif fault == "digest":
            conn.execute("update mains_non_gs_paper set preview_digest=?", ("f" * 64,))
        elif fault == "overlap":
            seed_paper(conn, "c" * 32, status="recovered")
        elif fault == "malformed-set":
            conn.execute("insert into setting values('mains_timed_set_v1','{}')")
        elif fault == "overflow":
            conn.execute("update mains_non_gs_paper set revision=9223372036854775806")
    pack_raw(source, archive, latest_version())
    with pytest.raises(BackupError):
        restore_backup(archive, output)
    assert not output.exists()
    archive.unlink()
    if fault != "timed":
        with pytest.raises(BackupError):
            create_backup(source, archive)
        assert not archive.exists()
