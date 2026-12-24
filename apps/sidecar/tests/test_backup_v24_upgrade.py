"""Exact schema24 backup isolation; synthetic study rows only."""

import hashlib
import json
import sqlite3
from contextlib import closing

import pytest

from jarvis.db.migrate import latest_version, migrate
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_study_backup import contents, repack


def populate_source(path, version):
    with closing(sqlite3.connect(path, isolation_level=None)) as conn:
        migrate(conn, target=version)
        conn.execute(
            "insert into syllabus_node(id,title,kind,reviewed) values('node','Synthetic','microtheme',1)"
        )
        conn.execute("insert into question(id,kind,source,stem,created_at) values(1,'mcq','pyq','q','x')")
        conn.execute("insert into card(id,question_id,due,state_json,created_at) values(1,1,'x','{}','x')")
        conn.execute("insert into review_log(id,card_id,rating,reviewed_at) values(1,1,3,'2026-12-24')")
        conn.execute("insert into review_objective_evidence values(1,'2026-12-24T00:00:00Z',1,86400)")
        conn.execute("insert into review_generation_exposure values(1,?)", ("a" * 64,))
        conn.execute("insert into review_cycle_binding values(1,'node',?)", ("b" * 64,))
        conn.execute(
            "insert into current_affairs_entry(source_id,url_key,url,title,published_at) "
            "values ('pib','https://pib.gov.in/x','https://pib.gov.in/x','Synthetic','2026-12-24T00:00:00+00:00')"
        )
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values ('current_affairs','pib:https://pib.gov.in/x','node','node','owner-related')"
        )
        if version >= 24:
            conn.execute("insert into ontology_loaded_state values(1,?,?)", ("c" * 64, "d" * 64))
            conn.execute("insert into ontology_loaded_node values('node',?,?)", ("c" * 64, "e" * 64))
            conn.execute(
                "update ca_edition_binding set proposal_token=?,proposal_digest=?,proposal_expires_at=?,"
                "approved_link_generation=link_generation,approved_headline_sha256=?,"
                "approved_ontology_generation=?,approved_lineage_sha256=?,approved_at=?",
                ("f" * 64, "1" * 64, "2026-12-24T00:05:00+00:00", "2" * 64, "c" * 64, "e" * 64, "2026-12-24"),
            )


def pack_raw(source, archive, version):
    raw = source.read_bytes()
    repack(
        archive,
        **{
            "manifest.json": json.dumps(
                {
                    "format_version": 1,
                    "schema_version": version,
                    "bytes": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                }
            ).encode(),
            "jarvis.db": raw,
        },
    )


def test_v23_upgrade_preserves_all_evidence_and_no_new_authority(tmp_path):
    source, archive, target = [tmp_path / name for name in ("v23.db", "old.zip", "new.db")]
    populate_source(source, 23)
    pack_raw(source, archive, 23)
    original = source.read_bytes(), archive.read_bytes()
    preview = inspect_backup(archive)
    assert preview["schema_version"] == 23
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, target)
    assert not target.exists()
    restore_backup(archive, target, preview=preview, upgrade=(23, latest_version()))
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(target)) as new:
        for table in (
            "review_log",
            "review_objective_evidence",
            "review_generation_exposure",
            "review_cycle_binding",
            "current_affairs_entry",
            "link",
        ):
            assert (
                old.execute(f"select * from {table}").fetchall()
                == new.execute(f"select * from {table}").fetchall()
            )
        for table in ("ontology_loaded_state", "ontology_loaded_node", "ca_edition_binding"):
            assert new.execute(f"select count(*) from {table}").fetchone()[0] == 0
        assert new.execute("select max(version) from schema_migrations").fetchone()[0] == latest_version()
    assert (source.read_bytes(), archive.read_bytes()) == original


def test_v24_backup_scrubs_live_edition_authority_but_preserves_history(tmp_path):
    source, archive, target = [tmp_path / name for name in ("v24.db", "safe.zip", "restored.db")]
    populate_source(source, latest_version())
    original = source.read_bytes()
    create_backup(source, archive)
    raw = contents(archive)["jarvis.db"]
    assert b"f" * 64 not in raw and b"1" * 64 not in raw
    restore_backup(archive, target)
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(target)) as new:
        fields = (
            "link_generation,approval_revision,approved_link_generation,approved_headline_sha256,"
            "approved_ontology_generation,approved_lineage_sha256,approved_at"
        )
        assert (
            old.execute(f"select {fields} from ca_edition_binding").fetchall()
            == new.execute(f"select {fields} from ca_edition_binding").fetchall()
        )
        assert new.execute(
            "select proposal_token,proposal_digest,proposal_expires_at from ca_edition_binding"
        ).fetchall() == [(None, None, None)]
        for table in ("ontology_loaded_state", "ontology_loaded_node"):
            assert new.execute(f"select count(*) from {table}").fetchone()[0] == 0
        assert old.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 1
    assert source.read_bytes() == original


@pytest.mark.parametrize("fault", ["pending", "active"])
def test_restore_refuses_forged_live_edition_authority(tmp_path, fault):
    source, archive, target = [tmp_path / name for name in ("v24.db", "forged.zip", "refused.db")]
    populate_source(source, latest_version())
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        if fault == "pending":
            conn.execute("delete from ontology_loaded_node")
            conn.execute("delete from ontology_loaded_state")
        else:
            conn.execute(
                "update ca_edition_binding set proposal_token=null,"
                "proposal_digest=null,proposal_expires_at=null"
            )
    pack_raw(source, archive, latest_version())
    with pytest.raises(BackupError, match="excluded"):
        restore_backup(archive, target)
    assert not target.exists()


def test_v23_new_target_requires_exact_flag_and_rejects_old_target(tmp_path):
    from jarvis.study_backup import main

    source, archive, target = [tmp_path / name for name in ("v23.db", "old.zip", "new.db")]
    populate_source(source, 23)
    pack_raw(source, archive, 23)
    with pytest.raises(BackupError):
        restore_backup(archive, target, upgrade=(22, latest_version()))
    with pytest.raises(BackupError, match="approval"):
        restore_backup(archive, target, upgrade=(22, latest_version()))
    args = ["restore", "--archive", str(archive), "--output", str(target)]
    with pytest.raises(SystemExit):
        main([*args, "--upgrade-v23"])
    with pytest.raises(SystemExit):
        main([*args, "--upgrade-v22-to-v23"])
    assert not target.exists()
    assert main([*args, "--upgrade-from", "23", "--upgrade-to", str(latest_version())]) == 0
