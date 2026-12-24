"""One pin per migration: the hash of its SQL and the tables it adds.

A backup made on an older schema is upgraded only while every migration still equals its pin, so changing
the text of a shipped migration refuses old backups instead of upgrading them wrongly.

`python -m jarvis.db.pins` writes the pin of every migration that has none. To repin a migration that is
still being written, delete its pin file first. Never do that for a migration that has shipped.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from jarvis.db.migrate import Migration, connect, load_migrations, migrate

PINS_DIR = Path(__file__).parent / "pins"


@dataclass(frozen=True)
class Pin:
    sha256: str
    tables: frozenset[str]


def pin_path(version: int, name: str) -> Path:
    return PINS_DIR / f"{version:04d}_{name}.json"


def sql_digest(migration: Migration) -> str:
    """The version is left out on purpose: renumbering a migration does not change what it does."""
    body = json.dumps(
        [migration.name, migration.up, migration.down], ensure_ascii=True, separators=(",", ":")
    )
    return hashlib.sha256(body.encode()).hexdigest()


def load_pin(migration: Migration) -> Pin | None:
    try:
        raw = json.loads(pin_path(migration.version, migration.name).read_text(encoding="utf-8"))
        return Pin(raw["sha256"], frozenset(raw["tables"]))
    except (OSError, ValueError, KeyError, TypeError):
        return None


def pins_match(migrations: list[Migration]) -> bool:
    pins = [load_pin(m) for m in migrations]
    return all(p is not None and p.sha256 == sql_digest(m) for p, m in zip(pins, migrations, strict=True))


def _tables(conn: sqlite3.Connection) -> set[str]:
    return {
        row[0]
        for row in conn.execute(
            "select name from sqlite_schema where type='table' and substr(name,1,7) <> 'sqlite_'"
        )
    }


def write_missing_pins() -> list[Path]:
    written = []
    with closing(connect(":memory:")) as conn:
        for migration in load_migrations():
            before = _tables(conn)
            migrate(conn, target=migration.version)
            path = pin_path(migration.version, migration.name)
            if path.exists():
                continue
            added = sorted(_tables(conn) - before - {"schema_migrations"})
            PINS_DIR.mkdir(exist_ok=True)
            path.write_text(
                json.dumps({"sha256": sql_digest(migration), "tables": added}, indent=2) + "\n",
                encoding="utf-8",
                newline="\n",
            )
            written.append(path)
    return written


if __name__ == "__main__":
    for item in write_missing_pins():
        print(f"wrote {item.name}")
