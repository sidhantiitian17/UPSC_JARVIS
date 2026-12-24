"""Drop-in privacy declarations.

Every feature that adds a table, or a setting key that must stay on this device, adds
`privacy/ext/<feature>.py` with one `PRIVACY = PrivacyExtension(...)`. The privacy panel, deletion and study
backups then follow it. `tests/test_privacy_ext.py` fails for a new table that nobody declares.

    PRIVACY = PrivacyExtension(
        category=Category(id="ask_history", title="Questions you asked", description="…", warning="…"),
        count=lambda conn: conn.execute("select count(*) from ask_turn").fetchone()[0],
        clear=lambda conn: conn.execute("delete from ask_turn"),
        tables={"ask_turn": "backup", "ask_index_job": "transient"},
        local_settings=("ask_window_open",),
    )

`count` and `clear` run inside the caller's lock and transaction: do not commit, do no other I/O.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from types import ModuleType
from typing import Literal

from jarvis.ext_modules import ExtensionError, load_ext_modules

# Schemas up to this one are handled by name in privacy/service.py and study_backup.py.
LAST_BUILT_IN_SCHEMA = 27


@dataclass(frozen=True)
class Category:
    id: str
    title: str
    description: str
    warning: str


@dataclass(frozen=True)
class PrivacyExtension:
    category: Category | str
    """A new category, or the id of a built-in one that these records belong to."""
    count: Callable[[sqlite3.Connection], int]
    clear: Callable[[sqlite3.Connection], object]
    """Runs before the built-in deletion of the category, so rows that point at built-in rows go first."""
    tables: Mapping[str, Literal["backup", "transient"]] = field(default_factory=dict)
    """`backup`: kept in study backups. `transient`: emptied in every backup and refused in a restore."""
    local_settings: tuple[str, ...] = ()
    """Setting keys that never leave this device. A trailing `*` matches any ending."""
    also_cleared_by: tuple[str, ...] = ()
    """Other categories whose deletion must clear these records too."""

    @property
    def category_id(self) -> str:
        return self.category if isinstance(self.category, str) else self.category.id


_NAME = re.compile(r"[a-z][a-z0-9_]*")
_SETTING = re.compile(r"[A-Za-z0-9_.:-]+\*?")


def load_privacy_extensions(
    built_in: tuple[str, ...], package: ModuleType | None = None
) -> list[PrivacyExtension]:
    """Import and check every declaration. A wrong one raises: it must never be skipped silently."""
    if package is None:
        import jarvis.privacy.ext as package
    found: list[PrivacyExtension] = []
    ids, tables = set(built_in), set()
    for module in load_ext_modules(package):
        ext = getattr(module, "PRIVACY", None)

        def refuse(why: str, name: str = module.__name__) -> ExtensionError:
            return ExtensionError(f"{name}: {why}")

        if not isinstance(ext, PrivacyExtension):
            raise refuse("needs PRIVACY = PrivacyExtension(...)")
        if isinstance(ext.category, Category):
            if not _NAME.fullmatch(ext.category.id) or ext.category.id in ids:
                raise refuse(f"category id {ext.category.id!r} is invalid or already used")
            ids.add(ext.category.id)
        elif ext.category not in built_in:
            raise refuse(f"unknown built-in category {ext.category!r}")
        if not set(ext.also_cleared_by) <= set(built_in):
            raise refuse("also_cleared_by may only name built-in categories")
        for table, handling in ext.tables.items():
            if not _NAME.fullmatch(table) or handling not in ("backup", "transient") or table in tables:
                raise refuse(f"table {table!r} is invalid or declared twice")
            tables.add(table)
        if not all(_SETTING.fullmatch(key) for key in ext.local_settings):
            raise refuse("local_settings must be plain keys, optionally ending in *")
        found.append(ext)
    return found
