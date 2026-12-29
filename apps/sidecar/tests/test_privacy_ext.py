"""WU-P01-302: drop-in privacy declarations (specs/extension-seams.feature)."""

import importlib
import sqlite3
import sys
from contextlib import closing

import pytest

from jarvis.db.migrate import connect, load_migrations, migrate
from jarvis.db.pins import load_pin
from jarvis.ext_modules import ExtensionError
from jarvis.privacy import service
from jarvis.privacy.ext import LAST_BUILT_IN_SCHEMA, load_privacy_extensions
from jarvis.study_backup import BackupError, create_backup, restore_backup
from tests.test_backup_v24_upgrade import pack_raw

HEAD = "from jarvis.privacy.ext import Category, PrivacyExtension\n"
# Existing tables stand in for new ones: declarations do not care who created a table.
DEMO = (
    HEAD
    + """
PRIVACY = PrivacyExtension(
    category=Category(id="demo", title="Demo notes", description="d", warning="w"),
    count=lambda conn: conn.execute("select count(*) from pyq_notebook").fetchone()[0],
    clear=lambda conn: conn.execute("delete from pyq_notebook"),
    tables={"pyq_notebook": "transient", "external_mock_result": "backup"},
    local_settings=("demo_window", "demo_cache:*"),
    also_cleared_by=("library",),
)
"""
)
JOINED = (
    HEAD
    + """
PRIVACY = PrivacyExtension(
    category="focus",
    count=lambda conn: 5,
    clear=lambda conn: conn.execute("delete from external_mock_result"),
)
"""
)


@pytest.fixture
def declare(tmp_path, monkeypatch):
    def write(**modules):
        root = tmp_path / "fake_privacy_ext"
        root.mkdir()
        (root / "__init__.py").write_text("")
        for name, source in modules.items():
            (root / f"{name}.py").write_text(source)
        monkeypatch.syspath_prepend(str(tmp_path))
        importlib.invalidate_caches()
        package = importlib.import_module("fake_privacy_ext")
        monkeypatch.setattr(
            service, "load_privacy_extensions", lambda built_in: load_privacy_extensions(built_in, package)
        )

    yield write
    for name in [n for n in sys.modules if n.startswith("fake_privacy_ext")]:
        del sys.modules[name]


@pytest.fixture
def db(tmp_path):
    conn = connect(tmp_path / "live.db")
    migrate(conn)
    conn.execute(
        "insert into pyq_notebook values ('q',?,2024,'prelims','gs1',1,'private note',?)",
        ("a" * 64, "b" * 36),
    )
    conn.execute("insert into external_mock_result values ('2026-12-01','Mock',100,200)")
    conn.executemany(
        "insert into setting values (?,'1')", [("demo_window",), ("demo_cache:7",), ("demo_other",)]
    )
    yield conn
    conn.close()


def one(conn, sql):
    return conn.execute(sql).fetchone()[0]


def category(conn, name):
    rows = service.summary(conn, None, None, None)["categories"]
    return next((c for c in rows if c["id"] == name), None)


def test_declared_category_is_listed_counted_and_cleared_alone(declare, db):
    declare(demo=DEMO)
    assert category(db, "demo")["title"] == "Demo notes" and category(db, "demo")["count"] == 1
    service.delete_category(db, "demo")
    assert category(db, "demo")["count"] == 0
    assert one(db, "select count(*) from external_mock_result") == 1


def test_a_built_in_deletion_reaches_records_that_belong_to_it(declare, db):
    declare(demo=DEMO, joined=JOINED)
    assert category(db, "focus")["count"] == 5
    service.delete_category(db, "focus")
    assert one(db, "select count(*) from external_mock_result") == 0
    service.delete_category(db, "library")
    assert one(db, "select count(*) from pyq_notebook") == 0


def test_a_failing_clear_rolls_everything_back(declare, db):
    declare(
        demo=DEMO,
        fails=JOINED.replace('"focus"', '"library"').replace(
            "from external_mock_result", "from no_such_table"
        ),
    )
    with pytest.raises(sqlite3.Error):
        service.delete_category(db, "library")
    assert not db.in_transaction
    assert one(db, "select count(*) from pyq_notebook") == 1


def test_transient_tables_and_local_settings_stay_out_of_backups(declare, db, tmp_path):
    declare(demo=DEMO)
    source, archive, output = tmp_path / "live.db", tmp_path / "b.zip", tmp_path / "restored.db"
    create_backup(source, archive)
    restore_backup(archive, output)
    with closing(sqlite3.connect(output)) as copy:
        assert one(copy, "select count(*) from pyq_notebook") == 0
        assert one(copy, "select count(*) from external_mock_result") == 1
        assert copy.execute("select key from setting where key glob 'demo_*'").fetchall() == [("demo_other",)]
    assert b"private note" not in output.read_bytes()
    assert one(db, "select count(*) from pyq_notebook") == 1
    assert one(db, "select count(*) from setting where key glob 'demo_*'") == 3


@pytest.mark.parametrize(
    "row",
    [
        "insert into setting values ('demo_cache:9','1')",
        "insert into pyq_notebook values ('q','" + "a" * 64 + "',2024,'p','g',1,'n','" + "b" * 36 + "')",
    ],
)
def test_forged_backup_with_excluded_rows_is_refused(declare, tmp_path, row):
    source, archive = tmp_path / "forged.db", tmp_path / "forged.zip"
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        migrate(conn)
        conn.execute(row)
        version = len(load_migrations())
    pack_raw(source, archive, version)
    restore_backup(archive, tmp_path / "allowed.db")
    declare(demo=DEMO)
    with pytest.raises(BackupError, match="excluded"):
        restore_backup(archive, tmp_path / "refused.db")


@pytest.mark.parametrize(
    "source",
    [
        "raise ValueError('x')",
        "PRIVACY = {}",
        DEMO.replace('id="demo"', 'id="library"'),
        JOINED.replace('"focus"', '"nonsense"'),
        DEMO.replace('("library",)', '("demo2",)'),
        DEMO.replace('"transient"', '"maybe"'),
        DEMO.replace('pyq_notebook"', 'x; drop table card"'),
        DEMO.replace("demo_window", "demo[window"),
    ],
)
def test_wrong_declaration_is_refused_and_named(declare, source):
    declare(broken=source)
    with pytest.raises(ExtensionError, match=r"fake_privacy_ext\.broken"):
        service.extensions()


def test_every_new_table_says_how_privacy_and_backup_treat_it():
    """If this fails, add your table to a module in jarvis/privacy/ext."""
    with closing(connect()) as conn:
        migrate(conn)
        shadow = {r["name"] for r in conn.execute("pragma table_list") if r["type"] == "shadow"}
        present = {r[0] for r in conn.execute("select name from sqlite_schema where type='table'")}
    added = {
        table
        for migration in load_migrations()[LAST_BUILT_IN_SCHEMA:]
        for table in (load_pin(migration) or pytest.fail(f"{migration.name} has no pin")).tables
    }
    declared = {table for ext in service.extensions() for table in ext.tables}
    assert (added - shadow) & present <= declared, "undeclared tables"
    assert declared <= present, "declared tables that do not exist"


def test_shipped_declarations_count_and_clear_on_an_empty_database():
    with closing(connect()) as conn:
        migrate(conn)
        for ext in service.extensions():
            assert ext.count(conn) == 0
            ext.clear(conn)
            assert not conn.in_transaction


def test_weekly_tests_and_value_tags_backup_and_erase(tmp_path):
    """Durable study records are backed up; selective erasure keeps independent PYQ receipts."""
    source, archive, output = tmp_path / "source.db", tmp_path / "study.zip", tmp_path / "copy.db"
    with closing(connect(source)) as conn:
        migrate(conn)
        doc = conn.execute(
            "insert into document(sha256,path,title,page_count,added_at) "
            "values('fictional','local','Fictional',1,'x')"
        ).lastrowid
        chunk = conn.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) "
            "values (?,1,0,'fictional text',0,14)",
            (doc,),
        ).lastrowid
        conn.execute(
            "insert into mains_value_addition("
            "id,chunk_id,source_digest,category,owner_note,created_at,updated_at) "
            "values(?,?,?,'quote','fictional note','x','x')",
            ("c" * 32, chunk, "a" * 64),
        )
        conn.execute("insert into mains_value_addition_tag values (?,'private tag')", ("c" * 32,))
        # One pure independent PYQ weekly test and one generated-source weekly test.
        for week, origin in [(1, "pyq"), (2, "generated")]:
            question_id = conn.execute(
                "insert into question(kind,source,stem,options_json,answer_index,created_at) values "
                "('mcq',?,'fictional question','[\"a\",\"b\"]',0,'x')",
                (origin,),
            ).lastrowid
            test_id = conn.execute(
                "insert into weekly_test(iso_year,iso_week,week_start,item_count,"
                "due_count,verified_count,created_at) "
                "values(2026,?,'2026-01-01',1,0,1,'x')",
                (week,),
            ).lastrowid
            conn.execute(
                "insert into weekly_test_item(test_id,position,question_id,pool,source,"
                "subject,stem,options_json,"
                "answer_index,snapshot_hash) values(?,0,?,'verified',?,'topic',"
                "'fictional snapshot','[\"a\",\"b\"]',0,?)",
                (test_id, question_id, origin, "a" * 64),
            )
            conn.execute(
                "insert into setting(key,value_json) values(?,?)",
                (f"weekly_test_draft:2026-W{week:02}", f'[{{"question_id":{question_id},"chosen_index":0}}]'),
            )
        conn.execute("update weekly_test set item_count=2,verified_count=2 where iso_week=2")
        conn.execute(
            "insert into weekly_test_item(test_id,position,question_id,pool,source,subject,"
            "stem,options_json,answer_index,snapshot_hash) "
            "select ?,1,question_id,pool,source,subject,stem,options_json,answer_index,snapshot_hash "
            "from weekly_test_item where test_id=(select id from weekly_test where iso_week=1)",
            (test_id,),
        )
        assert category(conn, "review")["count"] == 2
        assert category(conn, "library")["count"] == 2  # book + value entry, not its tags
        create_backup(source, archive)
        restore_backup(archive, output)
        with closing(connect(output)) as copy:
            assert one(copy, "select count(*) from weekly_test") == 2
            assert one(copy, "select count(*) from weekly_test_item") == 3
            assert one(copy, "select count(*) from mains_value_addition_tag") == 1
            assert one(copy, "select count(*) from setting where key glob 'weekly_test_draft:*'") == 2
            service.delete_category(copy, "review")
            assert one(copy, "select count(*) from weekly_test") == 0
            assert one(copy, "select count(*) from mains_value_addition_tag") == 1
        service.delete_category(conn, "library")
        assert one(conn, "select count(*) from mains_value_addition_tag") == 0
        assert one(conn, "select count(*) from mains_value_addition") == 0
        assert [r[0] for r in conn.execute("select iso_week from weekly_test")] == [1]
        assert [r[0] for r in conn.execute("select source from weekly_test_item")] == ["pyq"]
        assert [
            r[0] for r in conn.execute("select key from setting where key glob 'weekly_test_draft:*'")
        ] == ["weekly_test_draft:2026-W01"]
        service.delete_category(conn, "review")
        assert one(conn, "select count(*) from weekly_test") == 0
        assert one(conn, "select count(*) from weekly_test_item") == 0
        assert one(conn, "select count(*) from setting where key glob 'weekly_test_draft:*'") == 0
        assert one(conn, "select count(*) from question where source='pyq'") == 1
        assert not list(conn.execute("pragma foreign_key_check"))
