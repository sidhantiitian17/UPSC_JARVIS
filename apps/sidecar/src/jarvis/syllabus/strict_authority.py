"""Retire existing local ontology authority when strict startup fails before AppState."""

from __future__ import annotations

import sqlite3
import stat
from contextlib import closing
from pathlib import Path

from jarvis.db.migrate import load_migrations, migrate
from jarvis.syllabus.active_ontology import authority_write, invalidate_loaded


def _schema(conn: sqlite3.Connection) -> list[tuple]:
    return conn.execute(
        "select type,name,tbl_name,sql from sqlite_schema "
        "where substr(name,1,7)<>'sqlite_' order by type,name"
    ).fetchall()


def retire_existing_profile_roster(data_dir: Path | None) -> None:
    """No AppState, provider, migration, or new on-disk database on invalid config.

    Trust only a regular existing profile with exact supported migration/schema
    history before deleting its two live ontology authority tables' rows.
    Historical owner receipts and all unrelated records remain untouched.
    """
    if data_dir is None:
        return
    path = Path(data_dir) / "jarvis.db"
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError:
        return
    if not stat.S_ISREG(mode):
        raise RuntimeError("Existing profile DB is not an ordinary file; roster retirement refused.")
    uri = f"{path.resolve(strict=True).as_uri()}?mode=rw"
    with closing(sqlite3.connect(uri, uri=True, isolation_level=None, timeout=5)) as conn:
        conn.execute("pragma foreign_keys=on")
        conn.execute("pragma trusted_schema=off")
        with authority_write(conn):
            names = {
                row[0]
                for row in conn.execute(
                    "select name from sqlite_schema where type='table' "
                    "and name in ('schema_migrations','ontology_loaded_state','ontology_loaded_node')"
                )
            }
            # An uninitialized profile or exact older schema has no such authority.
            if "schema_migrations" not in names:
                if names:
                    raise RuntimeError("Unknown ontology authority schema; roster retirement refused.")
                return
            migrations = load_migrations()
            applied = conn.execute("select version,name from schema_migrations order by version").fetchall()
            version = len(applied)
            known = [(migration.version, migration.name) for migration in migrations[:version]]
            if applied != known:
                raise RuntimeError("Unknown migration history; roster retirement refused.")
            if version < 24:
                if names != {"schema_migrations"}:
                    raise RuntimeError("Unexpected legacy ontology authority; roster retirement refused.")
                return
            if names != {"schema_migrations", "ontology_loaded_state", "ontology_loaded_node"}:
                raise RuntimeError("Missing ontology authority schema; roster retirement refused.")
            # Compare the entire exact schema, not just table names: unexpected
            # triggers or cascading foreign keys could otherwise mutate history.
            with closing(sqlite3.connect(":memory:", isolation_level=None)) as reference:
                migrate(reference, target=version)
                if _schema(conn) != _schema(reference):
                    raise RuntimeError("Unexpected profile schema; roster retirement refused.")
            invalidate_loaded(conn)
            if conn.execute("select 1 from ontology_loaded_node limit 1").fetchone() is not None:
                raise RuntimeError("Active ontology members were not retired; rollback.")


def note_failed_preflight(data_dir: Path | None, error: Exception) -> None:
    """Preserve the original strict config error even when retirement is unsafe."""
    try:
        retire_existing_profile_roster(data_dir)
    except (OSError, sqlite3.Error, ValueError, RuntimeError) as exc:
        error.add_note(
            "Prior ontology authority could not be safely retired. "
            f"Do not assume old edition receipts are invalidated: {type(exc).__name__}."
        )
