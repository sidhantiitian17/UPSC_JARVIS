"""SQLite connection helper and a tiny, reversible SQL migration runner.

Migration files live in `migrations/NNNN_name.sql` and contain a `-- up` section and a `-- down` section.
"""

from __future__ import annotations

import os
import re
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import sqlite_vec

from jarvis.gate.cloze_proof import recall_cloze_proof

MIGRATIONS_DIR = Path(__file__).parent / "migrations"
_FILE = re.compile(r"^(\d{4})_([a-z0-9_]+)\.sql$")


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    up: list[str]
    down: list[str]


def connect(path: str | Path = ":memory:") -> sqlite3.Connection:
    """Open a connection with foreign keys, WAL (file databases) and the sqlite-vec extension."""
    conn = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.create_function("recall_cloze_proof", 10, recall_cloze_proof, deterministic=True)
    conn.enable_load_extension(True)
    sqlite_vec.load(conn)
    conn.enable_load_extension(False)
    conn.execute("pragma foreign_keys = on")
    conn.execute("pragma busy_timeout = 5000")
    if str(path) != ":memory:":
        conn.execute("pragma journal_mode = wal")
        conn.execute("pragma synchronous = normal")
    return conn


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    if conn.in_transaction:
        # Refuse before the rollback boundary below: a nested call must not
        # roll back (and silently discard) the caller's transaction.
        raise RuntimeError("connection is already in a transaction")
    conn.execute("begin immediate")
    try:
        yield conn
        # COMMIT itself can fail (deferred constraints, I/O, busy readers).
        # Keep it inside the rollback boundary so future writes are not
        # accidentally absorbed by a half-finished transaction.
        conn.execute("commit")
    except BaseException as primary:
        # Some SQLite errors, including ON CONFLICT ROLLBACK, already rolled
        # back the transaction. Do not mask the primary failure.
        try:
            if conn.in_transaction:
                conn.execute("rollback")
        except BaseException:
            # A connection with an unresolved transaction is unsafe for
            # subsequent writes. Discard it rather than leaking pending work.
            try:
                conn.close()
            except BaseException:
                primary.add_note("Rollback and close failed; discard this connection and reopen.")
            else:
                primary.add_note("Rollback failed; the database connection was closed. Reopen it.")
        raise


def _statements(sql: str) -> list[str]:
    """Split a SQL script into complete statements (triggers contain semicolons)."""
    out: list[str] = []
    buf = ""
    for line in sql.splitlines(keepends=True):
        buf += line
        if sqlite3.complete_statement(buf):
            if buf.strip():
                out.append(buf.strip())
            buf = ""
    if buf.strip():
        raise ValueError(f"incomplete SQL statement: {buf.strip()[:60]}")
    return out


def load_migrations() -> list[Migration]:
    result = []
    for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
        m = _FILE.match(f.name)
        if not m:
            raise ValueError(f"bad migration file name: {f.name}")
        text = f.read_text(encoding="utf-8")
        parts = re.split(r"(?m)^-- (up|down)\s*$", text)
        sections = dict(zip(parts[1::2], parts[2::2], strict=False))
        if "up" not in sections or "down" not in sections:
            raise ValueError(f"{f.name} needs '-- up' and '-- down' sections")
        result.append(
            Migration(int(m.group(1)), m.group(2), _statements(sections["up"]), _statements(sections["down"]))
        )
    versions = [m.version for m in result]
    if versions != list(range(1, len(versions) + 1)):
        raise ValueError(f"migration versions must be 1..N without gaps, got {versions}")
    return result


def latest_version() -> int:
    return len(load_migrations())


def _ensure_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        "create table if not exists schema_migrations("
        "version integer primary key, name text not null, applied_at text not null)"
    )


def current_version(conn: sqlite3.Connection) -> int:
    _ensure_table(conn)
    return conn.execute("select coalesce(max(version), 0) from schema_migrations").fetchone()[0]


def _validate_history(conn: sqlite3.Connection, migrations: list[Migration]) -> int:
    """Refuse an incompatible branch/schema prefix rather than guessing from MAX(version)."""
    _ensure_table(conn)
    applied = [
        tuple(row) for row in conn.execute("select version,name from schema_migrations order by version")
    ]
    expected = [(migration.version, migration.name) for migration in migrations[: len(applied)]]
    if applied != expected:
        raise ValueError(
            "Incompatible migration history. Use the matching JARVIS version or restore a compatible backup; "
            "no migrations were applied to this history."
        )
    return len(applied)


def _copy_before_migration(conn: sqlite3.Connection, version: int) -> Path | None:
    """Keep the untouched database beside the live one, once per schema version it is upgraded from.

    A copy that already exists is from an earlier attempt at the same upgrade and is the one worth keeping.
    """
    file = next((row[2] for row in conn.execute("pragma database_list") if row[1] == "main"), "")
    if not file:
        return None
    live = Path(file)
    copy = live.with_name(f"{live.stem}.pre-migration-v{version}{live.suffix}")
    if copy.exists():
        return copy
    partial = copy.with_name(copy.name + ".partial")
    partial.unlink(missing_ok=True)
    try:
        with closing(sqlite3.connect(partial, isolation_level=None)) as target:
            partial.chmod(0o600)
            conn.backup(target)
            target.execute("pragma journal_mode = delete")
        with partial.open("r+b") as saved:
            os.fsync(saved.fileno())
        partial.replace(copy)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return copy


def migrate(conn: sqlite3.Connection, target: int | None = None) -> int:
    """Move the database to `target` (default: latest). Each step is atomic. Returns the new version.

    Without an explicit target this is the live upgrade: an older file database is copied beside itself first.
    """
    migrations = load_migrations()
    latest = len(migrations)
    live_upgrade = target is None
    target = latest if target is None else target
    if not 0 <= target <= latest:
        raise ValueError(f"unknown target version {target} (latest is {latest})")
    cur = _validate_history(conn, migrations)
    if live_upgrade and 0 < cur < target:
        _copy_before_migration(conn, cur)
    if target > cur:
        steps = [(m, m.up, True) for m in migrations if cur < m.version <= target]
    else:
        steps = [(m, m.down, False) for m in reversed(migrations) if target < m.version <= cur]
    for m, statements, going_up in steps:
        with transaction(conn):
            expected_version = m.version - 1 if going_up else m.version
            if _validate_history(conn, migrations) != expected_version:
                raise ValueError(
                    "Migration history changed during upgrade. Close other JARVIS processes and retry."
                )
            for stmt in statements:
                conn.execute(stmt)
            if going_up:
                conn.execute(
                    "insert into schema_migrations(version,name,applied_at) values (?,?,?)",
                    (m.version, m.name, datetime.now(UTC).isoformat()),
                )
            else:
                conn.execute("delete from schema_migrations where version = ?", (m.version,))
    return current_version(conn)
