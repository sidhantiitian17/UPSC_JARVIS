"""Migration-history safeguards for owner databases, including branch divergence."""
from pathlib import Path

import pytest

from jarvis.db.migrate import connect, latest_version, migrate


def populated(path: Path):
    conn = connect(path)
    migrate(conn, target=8)
    conn.execute(
        "insert into document(sha256,path,title,added_at) values (?,?,?,?)",
        ("synth", "/fake.pdf", "Synthetic", "t"),
    )
    conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,?,?,?,?,?)",
        (1, 1, 0, "test source", 0, 11),
    )
    return conn


def snapshot(conn):
    return (
        list(map(tuple, conn.execute("select * from schema_migrations order by version"))),
        list(map(tuple, conn.execute("select type,name,sql from sqlite_master order by type,name"))),
        list(map(tuple, conn.execute("select * from document"))),
        list(map(tuple, conn.execute("select * from chunk"))),
    )


def test_version_eight_owner_data_can_upgrade_and_reopen(tmp_path):
    path = tmp_path / "study.db"
    conn = populated(path)
    records = snapshot(conn)[2:]
    conn.close()
    conn = connect(path)
    assert migrate(conn) == latest_version()
    assert snapshot(conn)[2:] == records
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    assert conn.execute("select rowid from chunk_fts where chunk_fts match 'source'").fetchone()[0] == 1
    after = snapshot(conn)
    conn.close()
    conn = connect(path)
    assert migrate(conn) == latest_version()
    assert snapshot(conn) == after
    conn.close()


@pytest.mark.parametrize("corruption", ["newer", "different_name", "missing", "zero"])
def test_incompatible_migration_history_refuses_before_mutation(tmp_path, corruption):
    conn = populated(tmp_path / "study.db")
    if corruption == "newer":
        conn.execute("insert into schema_migrations values (?,?,?)", (latest_version() + 1, "future", "t"))
    elif corruption == "different_name":
        conn.execute("update schema_migrations set name='different_branch' where version=8")
    elif corruption == "missing":
        conn.execute("delete from schema_migrations where version=4")
    else:
        conn.execute("insert into schema_migrations values (0,'bad','t')")
    before = snapshot(conn)
    with pytest.raises(ValueError, match="migration history"):
        migrate(conn)
    assert snapshot(conn) == before
    conn.close()
