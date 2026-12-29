"""Deterministic durability cases on disposable synthetic databases only."""

import errno
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile

import pytest

from jarvis import study_backup
from jarvis.db.migrate import connect, latest_version, migrate, transaction
from tests.test_migration_history import populated


def test_deferred_commit_failure_rolls_back_and_allows_next_transaction(tmp_path):
    path = tmp_path / "constraint.db"
    with closing(connect(path)) as conn:
        conn.execute("create table parent(id integer primary key)")
        conn.execute(
            "create table child(id integer primary key, parent_id integer references parent(id) "
            "deferrable initially deferred)"
        )
        with pytest.raises(sqlite3.IntegrityError, match="FOREIGN KEY"):
            with transaction(conn):
                conn.execute("insert into child values (1, 999)")
        assert not conn.in_transaction
        assert conn.execute("select count(*) from child").fetchone()[0] == 0
        with transaction(conn):
            conn.execute("insert into parent values (1)")
            conn.execute("insert into child values (2, 1)")
        assert conn.execute("pragma foreign_key_check").fetchall() == []
    with closing(connect(path)) as reopened:
        assert [tuple(row) for row in reopened.execute("select * from child")] == [(2, 1)]


def test_sqlite_auto_rollback_does_not_mask_original_error(tmp_path):
    """A trigger/ON CONFLICT ROLLBACK can end the transaction before the helper catches it."""
    with closing(connect(tmp_path / "rollback.db")) as conn:
        conn.execute("create table sample(id integer primary key on conflict rollback)")
        with pytest.raises(sqlite3.IntegrityError, match="UNIQUE"):
            with transaction(conn):
                conn.execute("insert into sample values (1)")
                conn.execute("insert into sample values (1)")
        assert not conn.in_transaction
        assert conn.execute("select * from sample").fetchall() == []
        with transaction(conn):
            conn.execute("insert into sample values (2)")
        assert conn.execute("select id from sample").fetchone()[0] == 2


def test_rollback_failure_preserves_primary_error_and_discards_connection(tmp_path):
    path = tmp_path / "denied-rollback.db"
    conn = connect(path)
    conn.execute("create table sample(id integer primary key)")

    def deny_rollback(action, arg, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg == "ROLLBACK"
            else sqlite3.SQLITE_OK
        )

    conn.set_authorizer(deny_rollback)
    primary = sqlite3.OperationalError("synthetic primary write failure")
    with pytest.raises(sqlite3.OperationalError, match="synthetic primary") as found:
        with transaction(conn):
            conn.execute("insert into sample values (1)")
            raise primary
    assert found.value is primary
    with pytest.raises(sqlite3.ProgrammingError, match="closed"):
        conn.execute("select * from sample")

    with closing(connect(path)) as reopened:
        assert reopened.execute("select * from sample").fetchall() == []
        with transaction(reopened):
            reopened.execute("insert into sample values (2)")
        assert reopened.execute("select id from sample").fetchone()[0] == 2


def test_connection_already_closed_does_not_mask_primary_error(tmp_path):
    conn = connect(tmp_path / "closed.db")
    primary = RuntimeError("synthetic connection loss")
    with pytest.raises(RuntimeError, match="synthetic connection loss") as found:
        with transaction(conn):
            conn.close()
            raise primary
    assert found.value is primary


def test_child_interrupted_between_committed_and_uncommitted_fixture_writes(tmp_path):
    path = tmp_path / "interrupted.db"
    with closing(connect(path)) as conn:
        migrate(conn)
        conn.execute("insert into setting values ('fixture_committed','1')")
    code = """
import sys
from jarvis.db.migrate import connect, transaction
conn = connect(sys.argv[1])
with transaction(conn):
    conn.execute("insert into setting values ('fixture_child_committed','2')")
conn.execute("begin immediate")
conn.execute("insert into setting values ('fixture_uncommitted','3')")
print('fixture-ready', flush=True)
sys.stdin.read()
"""
    child = subprocess.Popen(
        [sys.executable, "-c", code, str(path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        # Bounded rendezvous: wait for read in a helper thread so a boot failure
        # cannot hang the test. The only process stopped is this test child.
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=1) as pool:
            line = pool.submit(child.stdout.readline)
            try:
                assert line.result(timeout=20).strip() == "fixture-ready"
            finally:
                if child.poll() is None:
                    child.kill()
        child.communicate(timeout=10)
    finally:
        if child.poll() is None:
            child.kill()
            child.communicate(timeout=10)

    with closing(connect(path)) as reopened:
        found = dict(reopened.execute("select key,value_json from setting where key glob 'fixture_*'"))
        assert found == {"fixture_committed": "1", "fixture_child_committed": "2"}
        assert reopened.execute("pragma integrity_check").fetchone()[0] == "ok"
        assert reopened.execute("pragma foreign_key_check").fetchall() == []


def test_enospc_during_partial_archive_write_never_publishes_or_changes_source(tmp_path, monkeypatch):
    source, archive = tmp_path / "source.db", tmp_path / "backup.zip"
    with closing(connect(source)) as conn:
        migrate(conn)
        conn.execute("insert into setting values ('focus_minutes','25')")
        before = [tuple(r) for r in conn.execute("select * from setting")]
        original = ZipFile.write

        def partial_then_full(z, filename, arcname=None, **_kwargs):
            # Write only fixture bytes into the staging member, then simulate
            # disk full. Never fill an actual volume or touch an owner file.
            if arcname == study_backup.DATABASE:
                z.writestr(arcname, Path(filename).read_bytes()[:100])
                raise OSError(errno.ENOSPC, "synthetic archive write failure")
            return original(z, filename, arcname)

        with monkeypatch.context() as scoped:
            scoped.setattr(ZipFile, "write", partial_then_full)
            with pytest.raises(OSError) as error:
                study_backup.create_backup(source, archive)
            assert error.value.errno == errno.ENOSPC
        assert not archive.exists()
        assert not list(tmp_path.glob(".jarvis-backup-*"))
        assert [tuple(r) for r in conn.execute("select * from setting")] == before
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        study_backup.create_backup(source, archive)
        output = tmp_path / "restored.db"
        study_backup.restore_backup(archive, output)
        with closing(connect(output)) as restored:
            assert (
                restored.execute("select value_json from setting where key='focus_minutes'").fetchone()[0]
                == "25"
            )
            assert restored.execute("pragma integrity_check").fetchone()[0] == "ok"


def test_prior_version_live_upgrade_keeps_saved_source_and_is_idempotent(tmp_path):
    path = tmp_path / "old.db"
    with closing(populated(path)) as conn:
        old_version = 8  # existing exact historical schema fixture, not a fabricated current schema
        before = {
            table: [tuple(r) for r in conn.execute(f"select * from {table} order by id")]
            for table in ("document", "chunk")
        }
    with closing(connect(path)) as conn:
        assert migrate(conn) == latest_version()
        saved = path.with_name(f"old.pre-migration-v{old_version}.db")
        assert saved.is_file()
        before_copy = saved.read_bytes()
        assert {
            table: [tuple(r) for r in conn.execute(f"select * from {table} order by id")] for table in before
        } == before
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        assert conn.execute("pragma foreign_key_check").fetchall() == []
        assert migrate(conn) == latest_version()
        assert saved.read_bytes() == before_copy
    with closing(sqlite3.connect(saved)) as saved_conn:
        assert saved_conn.execute("select max(version) from schema_migrations").fetchone()[0] == old_version
        assert {
            table: saved_conn.execute(f"select * from {table} order by id").fetchall() for table in before
        } == before


def test_week_of_study_and_three_book_fullcopy_round_trip(tmp_path, monkeypatch):
    from tests.acceptance_year_durability import run_study_durability

    run_study_durability(
        tmp_path,
        monkeypatch,
        days=7,
        books_count=3,
        minimum_reviews=5,
        cold_runs=0,
    )


def test_nested_transaction_refusal_preserves_outer_transaction(tmp_path):
    """A nested helper call must fail without rolling back the caller's work."""
    with closing(connect(tmp_path / "nested.db")) as conn:
        conn.execute("create table sample(id integer primary key)")
        with transaction(conn):
            conn.execute("insert into sample values (1)")
            with pytest.raises(RuntimeError, match="already in a transaction"):
                with transaction(conn):
                    conn.execute("insert into sample values (2)")
            assert conn.in_transaction
            conn.execute("insert into sample values (3)")
        assert [row[0] for row in conn.execute("select id from sample order by id")] == [1, 3]
