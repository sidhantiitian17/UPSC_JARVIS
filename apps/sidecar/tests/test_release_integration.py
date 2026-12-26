"""Integration migration proof: exact shipped v41 prefix and durable synthetic receipts."""

import sqlite3
from contextlib import closing

import pytest

from jarvis.db.migrate import connect, load_migrations, migrate
from jarvis.db.pins import pins_match
from jarvis.llm.client import LLMClient
from jarvis.mains.evaluation import checked_remarks
from jarvis.review.weekly_test import _write
from tests.test_tiered_routing import SCHEMA, Fake, config, msgs


def test_v41_quote_and_telegram_rows_survive_complete_release_migrations(tmp_path):
    path = tmp_path / "study.db"
    tables = ("quote_bank", "telegram_channel", "telegram_material")

    def records(conn):
        return {table: list(map(tuple, conn.execute(f"select * from {table}"))) for table in tables}

    migrations = load_migrations()
    assert [(m.version, m.name) for m in migrations[39:48]] == [
        (40, "quote_bank"),
        (41, "telegram_library"),
        (42, "weekly_test"),
        (43, "focus_sample_context"),
        (44, "mains_intro_conclusion_drill"),
        (45, "mains_diagram_sketch"),
        (46, "topper_diff"),
        (47, "value_bank_tags_attestation"),
        (48, "pyq_full_exam"),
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
        assert migrate(conn) >= 48
        assert records(conn) == before
        assert conn.execute("select count(*) from pyq_full_exam").fetchone()[0] == 0
        assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
        assert not conn.execute("pragma foreign_key_check").fetchall()
    with closing(connect(tmp_path / "study.pre-migration-v41.db")) as saved:
        assert saved.execute("select max(version) from schema_migrations").fetchone()[0] == 41
        assert records(saved) == before
    with closing(connect(path)) as conn:
        assert migrate(conn) >= 48
        assert records(conn) == before


def test_weekly_commit_failure_uses_shared_rollback_and_preserves_nested_owner():
    with closing(connect(":memory:")) as conn:
        conn.execute("create table p(id integer primary key)")
        conn.execute("create table c(parent integer references p(id) deferrable initially deferred)")
        with pytest.raises(sqlite3.IntegrityError), _write(conn):
            conn.execute("insert into c values(42)")
        assert not conn.in_transaction
        assert conn.execute("select count(*) from c").fetchone()[0] == 0
        with _write(conn):
            conn.execute("insert into p values(42)")
            with _write(conn):
                conn.execute("insert into c values(42)")
            assert conn.in_transaction
        assert not conn.in_transaction
        assert conn.execute("select count(*) from c").fetchone()[0] == 1


def test_code_first_no_dispatch_and_fallback_rechecks_exact_guard():
    with closing(connect(":memory:")) as conn:
        migrate(conn)
        local = Fake("local", ['{"answer": 2}'], kind="local")
        gateway = LLMClient(conn, config("code"), {"local": local})
        dispatch = []
        done = gateway.complete("t", msgs(), json_schema=SCHEMA,
                                code_first=lambda: '{"answer": 1}',
                                before_dispatch=lambda: dispatch.append(1))
        assert done.provider == "code" and dispatch == [] and local.calls == []

        def revoked():
            raise PermissionError("approval revoked")

        with pytest.raises(PermissionError, match="approval revoked"):
            gateway.complete("t", msgs(), json_schema=SCHEMA, code_first=lambda: None,
                             before_dispatch=revoked, cache_enabled=False)
        assert local.calls == []
        result = gateway.complete("t", msgs(), json_schema=SCHEMA, code_first=lambda: None,
                                  before_dispatch=lambda: dispatch.append(1), cache_enabled=False)
        assert result.provider == "local" and dispatch == [1] and local.calls == ["small"]


def test_mains_locator_and_unhashable_kinds_are_both_preserved():
    intro = "Opening sentence."
    part = "Cities need dignity and design."
    whole = intro + "\n\n" + part
    data = {
        "remarks": [
            {"quote": "Cities need dignity", "comment": "Clear observation.",
             "dimension": "body", "kind": "strength"},
            {"quote": "Cities need dignity", "comment": "Malformed.",
             "dimension": [], "kind": "strength"},
        ],
        "doubtful_facts": [{"quote": "Cities need dignity", "kind": []}],
    }
    remarks, facts, dropped = checked_remarks(data, part, whole, offset=len(intro) + 2)
    assert len(remarks) == 1 and facts == [] and dropped == 2
    assert remarks[0].paragraph == 2
    assert whole[remarks[0].span_start:remarks[0].span_end] == remarks[0].quote
