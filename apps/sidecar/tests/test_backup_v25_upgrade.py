"""Schema25 source/history and nonauthorizing paper archive regression."""

import hashlib
import json
import sqlite3
from contextlib import closing

import pytest

from jarvis.db.migrate import latest_version
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_backup_v24_upgrade import pack_raw, populate_source

PAPER = "a" * 32
FINISHED = "b" * 32


def seed_paper(db, paper=PAPER, status="timed"):
    finish_ms, finish_kind = (190, "recovered") if status == "finished" else (None, None)
    db.execute(
        "insert into mains_full_paper values(?,?,3,100,10800100,?,?)",
        (paper, status, finish_ms, finish_kind),
    )
    for i in range(20):
        fields = [
            i + 1,
            2,
            "Synthetic topic",
            f"Invented question {i}",
            10 if i < 10 else 15,
            "manual-authored",
            "",
        ]
        digest = hashlib.sha256(
            json.dumps(["full-paper-question-v1", *fields], ensure_ascii=True, separators=(",", ":")).encode(
                "ascii"
            )
        ).hexdigest()
        db.execute(
            "insert into mains_full_paper_slot(paper_id,slot_index,question_id,question_revision,"
            "topic,prompt,marks,provenance,attribution,snapshot_hash,answer,skipped) "
            "values(?,?,?,?,?,?,?,?,?,?,?,?)",
            (paper, i, *fields, digest, f"Draft {i}", int(i == 3)),
        )


def prep_current(path):
    populate_source(path, latest_version())
    with closing(sqlite3.connect(path, isolation_level=None)) as db:
        db.execute("insert into document(sha256,path,title,added_at) values('h','p','Synthetic','x')")
        db.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values(1,1,0,'a',0,1)"
        )
        db.execute(
            "insert into mains_value_addition(id,chunk_id,source_digest,category,owner_note,"
            "created_at,updated_at)"
            " values(?,1,?,'quote','Private note','x','x')",
            ("d" * 32, "e" * 64),
        )
        seed_paper(db)
        seed_paper(db, FINISHED, "finished")


def test_current_timed_archive_becomes_recovered_without_finishing(tmp_path):
    db, archive, output = [tmp_path / n for n in ("live.db", "backup.zip", "new.db")]
    prep_current(db)
    before = db.read_bytes()
    create_backup(db, archive)
    restore_backup(archive, output)
    with closing(sqlite3.connect(db)) as old, closing(sqlite3.connect(output)) as new:
        assert new.execute(
            "select status,revision,started_ms,deadline_ms,finished_ms,finish_kind "
            "from mains_full_paper where id=?",
            (PAPER,),
        ).fetchone() == ("recovered", 4, 100, 10800100, None, None)
        assert (
            new.execute("select * from mains_full_paper where id=?", (FINISHED,)).fetchone()
            == old.execute("select * from mains_full_paper where id=?", (FINISHED,)).fetchone()
        )
        for table in ("mains_value_addition", "mains_full_paper_slot"):
            assert (
                new.execute(f"select * from {table} order by 1,2").fetchall()
                == old.execute(f"select * from {table} order by 1,2").fetchall()
            )
    assert db.read_bytes() == before


def clear_authority(db):
    db.execute(
        "update ca_edition_binding set proposal_token=null,proposal_digest=null,proposal_expires_at=null"
    )
    db.execute("delete from ontology_loaded_node")
    db.execute("delete from ontology_loaded_state")


@pytest.mark.parametrize("fault", ["timed", "missing", "hash", "marks", "overflow"])
def test_refuse_malformed_or_authorizing_paper(tmp_path, fault):
    db, archive, output = [tmp_path / n for n in ("live.db", "backup.zip", "new.db")]
    prep_current(db)
    with closing(sqlite3.connect(db, isolation_level=None)) as conn:
        clear_authority(conn)
        if fault == "overflow":
            conn.execute("update mains_full_paper set revision=9223372036854775806 where id=?", (PAPER,))
        elif fault != "timed":
            conn.execute("update mains_full_paper set status='recovered' where id=?", (PAPER,))
            if fault == "missing":
                conn.execute("delete from mains_full_paper_slot where paper_id=? and slot_index=19", (PAPER,))
            elif fault == "hash":
                conn.execute(
                    "update mains_full_paper_slot set prompt='tampered' where paper_id=? and slot_index=19",
                    (PAPER,),
                )
            else:
                # Correct digest for wrong distribution: a hash failure alone
                # would not exercise the independent marks-roster requirement.
                digest = hashlib.sha256(
                    json.dumps(
                        [
                            "full-paper-question-v1",
                            20,
                            2,
                            "Synthetic topic",
                            "Invented question 19",
                            10,
                            "manual-authored",
                            "",
                        ],
                        ensure_ascii=True,
                        separators=(",", ":"),
                    ).encode("ascii")
                ).hexdigest()
                conn.execute(
                    "update mains_full_paper_slot set marks=10,snapshot_hash=? "
                    "where paper_id=? and slot_index=19",
                    (digest, PAPER),
                )
    if fault == "overflow":
        with pytest.raises(BackupError):
            create_backup(db, archive)
        assert not archive.exists()
    else:
        pack_raw(db, archive, latest_version())
        with pytest.raises(BackupError):
            restore_backup(archive, output)
        assert not output.exists()
        if fault != "timed":
            archive.unlink()
            with pytest.raises(BackupError):
                create_backup(db, archive)
            assert not archive.exists()


def test_exact_v24_upgrade_preserves_ca_history_no_inferred_papers(tmp_path):
    db, archive, output = [tmp_path / n for n in ("v24.db", "backup.zip", "new.db")]
    populate_source(db, 24)
    with closing(sqlite3.connect(db, isolation_level=None)) as conn:
        clear_authority(conn)
    pack_raw(db, archive, 24)
    before = archive.read_bytes()
    preview = inspect_backup(archive)
    assert preview["schema_version"] == 24
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, output)
    with pytest.raises(BackupError, match="approval"):
        restore_backup(archive, output, upgrade=(23, latest_version()))
    from jarvis.study_backup import main

    with pytest.raises(SystemExit):
        main(["restore", "--archive", str(archive), "--output", str(output), "--upgrade-v23-to-v24"])
    assert not output.exists()
    restore_backup(archive, output, preview=preview, upgrade=(24, latest_version()))
    with closing(sqlite3.connect(db)) as old, closing(sqlite3.connect(output)) as new:
        for table in (
            "review_log",
            "review_objective_evidence",
            "review_generation_exposure",
            "review_cycle_binding",
            "ca_edition_binding",
            "current_affairs_entry",
            "link",
        ):
            assert (
                new.execute(f"select * from {table}").fetchall()
                == old.execute(f"select * from {table}").fetchall()
            )
        for table in ("mains_full_paper", "mains_full_paper_slot", "mains_value_addition"):
            assert new.execute(f"select * from {table}").fetchall() == []
        assert new.execute("select max(version) from schema_migrations").fetchone() == (latest_version(),)
    assert archive.read_bytes() == before
