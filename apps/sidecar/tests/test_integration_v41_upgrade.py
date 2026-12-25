"""Integration migration proof: exact shipped v41 prefix and durable synthetic receipts."""

from contextlib import closing

from jarvis.db.migrate import connect, load_migrations, migrate
from jarvis.db.pins import pins_match


def test_v41_quote_and_telegram_rows_survive_exam_migration(tmp_path):
    path = tmp_path / "study.db"
    tables = ("quote_bank", "telegram_channel", "telegram_material")

    def records(conn):
        return {table: list(map(tuple, conn.execute(f"select * from {table}"))) for table in tables}

    migrations = load_migrations()
    assert [(m.version, m.name) for m in migrations[39:42]] == [
        (40, "quote_bank"),
        (41, "telegram_library"),
        (42, "pyq_full_exam"),
    ]
    assert pins_match(migrations)
    with closing(connect(path)) as conn:
        assert migrate(conn, target=41) == 41
        conn.execute(
            "insert into quote_bank(id,text,author,source_title,citation,public_domain_basis,"
            "source_excerpt,owner_verified,created_at) values(?,?,?,?,?,?,?,?,?)",
            ("fiction", "Original fixture sentence", "Fictional", "Fixture", "p1",
             "Original synthetic", "Original fixture sentence", 1, "2026-01-01"),
        )
        conn.execute(
            "insert into telegram_channel(id,access_hash,title,kind,origin,added_at) values(?,?,?,?,?,?)",
            (9, 123, "Synthetic channel", "channel", "finder", "2026-01-01"),
        )
        conn.execute(
            "insert into telegram_material(channel_id,channel_title,message_id,title,file_type,size,"
            "file_pin,caption,posted_at,topic,reason,status,updated_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (9, "Synthetic channel", 13, "Original file", "pdf", 100,
             "fixture-pin", "original", "2026-01-01", "fiction", "fixture", "suggested", "2026-01-01"),
        )
        before = records(conn)
    with closing(connect(path)) as conn:
        assert migrate(conn) >= 42
        assert records(conn) == before
        assert conn.execute("select count(*) from pyq_full_exam").fetchone()[0] == 0
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        assert not conn.execute("pragma foreign_key_check").fetchall()
    with closing(connect(tmp_path / "study.pre-migration-v41.db")) as saved:
        assert saved.execute("select max(version) from schema_migrations").fetchone()[0] == 41
        assert records(saved) == before
    with closing(connect(path)) as conn:
        assert migrate(conn) >= 42
        assert records(conn) == before
