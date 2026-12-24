"""WU-P01-301: migration pins, renumbering and the pre-migration copy (specs/extension-seams.feature)."""

import json
import shutil
import sqlite3
from contextlib import closing

import pytest

from jarvis.db import migrate as migrations
from jarvis.db import pins, renumber
from jarvis.db.migrate import connect, current_version, latest_version, load_migrations, migrate
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_backup_v24_upgrade import pack_raw, populate_source

NEXT = latest_version() + 1
SQL = "-- up\ncreate table {name}(id integer primary key, note text not null);\n-- down\ndrop table {name};\n"


@pytest.fixture
def schema(tmp_path, monkeypatch):
    """A writable copy of the migrations and pins; `add` drops in a new migration file."""
    sql, pin = tmp_path / "schema" / "migrations", tmp_path / "schema" / "pins"
    shutil.copytree(migrations.MIGRATIONS_DIR, sql)
    shutil.copytree(pins.PINS_DIR, pin)
    monkeypatch.setattr(migrations, "MIGRATIONS_DIR", sql)
    monkeypatch.setattr(pins, "PINS_DIR", pin)

    def add(name: str, number: int = NEXT):
        path = sql / f"{number:04d}_{name}.sql"
        path.write_text(SQL.format(name=name), encoding="utf-8")
        return path

    add.sql, add.pins = sql, pin
    return add


def names(folder):
    return sorted(p.name for p in folder.iterdir())[-2:]


def test_every_migration_is_pinned():
    unpinned = [m.name for m in load_migrations() if not pins.pins_match([m])]
    assert not unpinned, f"run `uv run python -m jarvis.db.pins` (new migrations only): {unpinned}"
    assert len(list(pins.PINS_DIR.glob("*.json"))) == latest_version()


def test_pins_list_the_tables_each_migration_adds(schema):
    for path in schema.pins.iterdir():
        path.unlink()
    assert len(pins.write_missing_pins()) == latest_version()
    for path in schema.pins.iterdir():
        original = pins.Path(pins.__file__).parent / "pins" / path.name
        assert json.loads(path.read_text()) == json.loads(original.read_text())


@pytest.mark.parametrize("version", [21, 24, latest_version()])
def test_older_backup_restores_after_a_new_migration(tmp_path, schema, version):
    source, archive, output = (tmp_path / n for n in ("old.db", "old.zip", "new.db"))
    if version == latest_version():
        populate_source(source, version)
        create_backup(source, archive)
    else:
        with closing(sqlite3.connect(source, isolation_level=None)) as conn:
            migrate(conn, target=version)
            conn.execute("insert into setting values ('focus_minutes','25')")
        pack_raw(source, archive, version)
    schema("demo_note")
    pins.write_missing_pins()
    preview = inspect_backup(archive)
    assert (preview["schema_version"], preview["current_schema_version"]) == (version, NEXT)
    for wrong in (None, (version, NEXT - 1), (20, NEXT)):
        with pytest.raises(BackupError):
            restore_backup(archive, output, preview=preview, upgrade=wrong)
    assert not output.exists()
    restore_backup(archive, output, preview=preview, upgrade=(version, NEXT))
    with closing(sqlite3.connect(output)) as conn:
        assert current_version(conn) == NEXT
        assert conn.execute("select count(*) from demo_note").fetchone() == (0,)


@pytest.mark.parametrize("fault", ["changed-sql", "missing-pin", "wrong-tables"])
def test_upgrade_is_refused_when_a_migration_does_not_match_its_pin(tmp_path, schema, fault):
    source, archive, output = (tmp_path / n for n in ("old.db", "old.zip", "new.db"))
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        migrate(conn, target=21)
    pack_raw(source, archive, 21)
    path = schema("demo_note")
    pins.write_missing_pins()
    pin = pins.pin_path(NEXT, "demo_note")
    if fault == "changed-sql":
        path.write_text(path.read_text().replace("note text not null", "note text"))
    elif fault == "missing-pin":
        pin.unlink()
    else:
        pin.write_text(json.dumps({**json.loads(pin.read_text()), "tables": []}))
    with pytest.raises(BackupError):
        restore_backup(archive, output, upgrade=(21, NEXT))
    assert not output.exists()


def test_renumber_moves_a_clashing_migration_and_its_pin(schema, capsys):
    schema("first")
    pins.write_missing_pins()
    # The same number, pinned on its own branch before the merge.
    schema("first").rename(schema.sql / "aside")
    schema("second")
    pins.write_missing_pins()
    (schema.sql / "aside").rename(schema.sql / f"{NEXT:04d}_first.sql")
    with pytest.raises(ValueError, match="without gaps"):
        load_migrations()
    before = pins.pin_path(NEXT, "second").read_text()
    assert renumber.main(["second"]) == 0
    assert f"{NEXT:04d}_second.sql -> {NEXT + 1:04d}_second.sql" in capsys.readouterr().out
    assert names(schema.sql) == [f"{NEXT:04d}_first.sql", f"{NEXT + 1:04d}_second.sql"]
    assert names(schema.pins) == [f"{NEXT:04d}_first.json", f"{NEXT + 1:04d}_second.json"]
    assert pins.pin_path(NEXT + 1, "second").read_text() == before
    assert pins.pins_match(load_migrations())


def test_renumber_writes_a_missing_pin_and_leaves_a_right_number_alone(schema, capsys):
    path = schema("only", NEXT + 3)
    assert renumber.main(["only"]) == 0
    assert not path.exists() and pins.pin_path(NEXT, "only").exists()
    assert renumber.main(["only"]) == 0
    assert renumber.main(["pyq"]) == 0
    assert (schema.sql / "0007_pyq.sql").exists()
    assert renumber.main(["absent"]) == 2
    assert "already has the right number" in capsys.readouterr().out


def old_database(path):
    with closing(connect(path)) as conn:
        migrate(conn, target=21)
        conn.execute("insert into setting values ('focus_minutes','25')")


def test_live_database_is_copied_once_before_migration(tmp_path):
    live, copy = tmp_path / "jarvis.db", tmp_path / "jarvis.pre-migration-v21.db"
    old_database(live)
    with closing(connect(live)) as conn:
        migrate(conn)
        conn.execute("update setting set value_json='50' where key='focus_minutes'")
        migrate(conn)
    with closing(sqlite3.connect(copy)) as kept:
        assert current_version(kept) == 21
        assert kept.execute("select value_json from setting where key='focus_minutes'").fetchone() == ("25",)
    assert sorted(p.name for p in tmp_path.iterdir() if "-wal" not in p.name and "-shm" not in p.name) == [
        "jarvis.db",
        copy.name,
    ]


def test_a_copy_from_an_earlier_attempt_is_kept(tmp_path):
    live, copy = tmp_path / "jarvis.db", tmp_path / "jarvis.pre-migration-v21.db"
    old_database(live)
    copy.write_bytes(b"earlier")
    with closing(connect(live)) as conn:
        migrate(conn)
    assert copy.read_bytes() == b"earlier"


def test_no_copy_for_new_memory_or_targeted_databases(tmp_path):
    for target in (None, 21):
        with closing(connect(tmp_path / f"new-{target}.db")) as conn:
            migrate(conn, target)
            migrate(conn, target or latest_version())
    with closing(connect()) as conn:
        migrate(conn, 21)
        migrate(conn)
    assert not list(tmp_path.glob("*pre-migration*"))


def test_failed_copy_stops_the_migration(tmp_path, monkeypatch):
    live = tmp_path / "jarvis.db"
    old_database(live)

    def full(_):
        raise OSError("disk full")

    monkeypatch.setattr(migrations.os, "fsync", full)
    with closing(connect(live)) as conn:
        with pytest.raises(OSError, match="disk full"):
            migrate(conn)
        assert current_version(conn) == 21
    assert not list(tmp_path.glob("*pre-migration*"))
