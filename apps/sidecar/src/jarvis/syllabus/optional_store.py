"""Saved versions of the owner's custom optional subject: save, use, switch back, remove.

Each version is the canonical text the preview validated, stored under its own digest. The one in
use is laid over the file nodes inside `sync_ontology`; an unreadable or altered version is never
used, and its state is reported instead of breaking the rest of the syllabus.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.syllabus import custom_optional
from jarvis.syllabus.active_ontology import digest

VERSION_PREFIX = "syllabus_custom_optional_v1:"
POINTER_KEY = "syllabus_custom_optional_active_v1"
MAX_VERSIONS = 5

Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class _Version(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    saved_at: str
    artifact: str = Field(max_length=custom_optional.MAX_TEXT)


class _Pointer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    active: Digest | None = None
    previous: Digest | None = None
    # False until something has been active once: "previous: none" is then a real state to return to.
    can_roll_back: bool = False


class SaveIn(custom_optional.Input):
    expected_overlay_digest: Digest


class OptionalSwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    overlay_digest: Digest | None  # None: stop using a custom optional
    expected_roster_sha256: Digest


class RollbackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_active: Digest | None
    expected_roster_sha256: Digest


class VersionOut(BaseModel):
    overlay_digest: str
    saved_at: str
    titles: list[str]
    node_count: int
    active: bool


class OptionalStatusOut(BaseModel):
    active: str | None
    active_damaged: bool
    previous: str | None
    can_roll_back: bool
    versions: list[VersionOut]
    damaged: int


def overlay_digest(artifact: str) -> str:
    return digest(["custom-optional-overlay-v1", json.loads(artifact)])


def _read(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return None if row is None else row[0]


def _write(conn: sqlite3.Connection, key: str, value: BaseModel) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, json.dumps(value.model_dump(), ensure_ascii=False)),
    )


def _load(conn: sqlite3.Connection, version: str) -> tuple[_Version, list[custom_optional.AddedNode]] | None:
    """A saved version, re-validated in full on every use."""
    raw = _read(conn, VERSION_PREFIX + version)
    if raw is None:
        return None
    try:
        stored = _Version.model_validate_json(raw)
        nodes, artifact = custom_optional.parse(custom_optional.Input(format="json", text=stored.artifact))
        if artifact != stored.artifact or overlay_digest(artifact) != version:
            return None
    except (ValidationError, ValueError, TypeError, RecursionError):
        return None
    return stored, nodes


def _pointer(conn: sqlite3.Connection) -> _Pointer | None:
    raw = _read(conn, POINTER_KEY)
    if raw is None:
        return _Pointer()
    try:
        return _Pointer.model_validate_json(raw)
    except (ValidationError, TypeError, ValueError):
        return None


def _digests(conn: sqlite3.Connection) -> list[str]:
    return [
        row[0][len(VERSION_PREFIX) :]
        for row in conn.execute(
            "select key from setting where key glob ? order by key", (VERSION_PREFIX + "*",)
        )
    ]


def active_nodes(conn: sqlite3.Connection) -> list[custom_optional.AddedNode]:
    pointer = _pointer(conn)
    if pointer is None or pointer.active is None:
        return []
    loaded = _load(conn, pointer.active)
    return [] if loaded is None else loaded[1]


def known_ids(conn: sqlite3.Connection) -> set[str]:
    """Every node id that belongs to a tree the owner saved here (also ones kept only for their links)."""
    return {node.id for v in _digests(conn) if (loaded := _load(conn, v)) for node in loaded[1]}


def save(conn: sqlite3.Connection, body: SaveIn) -> str:
    """Keep a validated tree. This does not use it yet."""
    _, artifact = custom_optional.parse(custom_optional.Input(format=body.format, text=body.text))
    version = overlay_digest(artifact)
    if version != body.expected_overlay_digest:
        raise custom_optional.Conflict("The document is not the one you previewed. Preview it again.")
    if _load(conn, version) is not None:
        return version
    if version not in (existing := _digests(conn)) and len(existing) >= MAX_VERSIONS:
        raise custom_optional.Conflict(
            f"{MAX_VERSIONS} versions are already saved. Remove one you no longer need first."
        )
    _write(
        conn,
        VERSION_PREFIX + version,
        _Version(saved_at=datetime.now(UTC).isoformat(), artifact=artifact),
    )
    return version


def switch(conn: sqlite3.Connection, version: str | None) -> None:
    """Point at another saved version (or none). The caller syncs the ontology in the same transaction."""
    if version is not None and _load(conn, version) is None:
        raise custom_optional.Conflict("That saved version is missing or damaged.")
    pointer = _pointer(conn) or _Pointer()
    if pointer.active == version:
        return
    _write(conn, POINTER_KEY, _Pointer(active=version, previous=pointer.active, can_roll_back=True))


def roll_back(conn: sqlite3.Connection, expected_active: str | None) -> None:
    pointer = _pointer(conn)
    if pointer is None or not pointer.can_roll_back:
        raise custom_optional.Conflict("There is no earlier state to go back to.")
    if pointer.active != expected_active:
        raise custom_optional.Conflict("The optional subject in use has changed. Refresh first.")
    switch(conn, pointer.previous)


def remove(conn: sqlite3.Connection, version: str) -> None:
    if _read(conn, VERSION_PREFIX + version) is None:
        raise KeyError(version)
    pointer = _pointer(conn) or _Pointer()
    if pointer.active == version:
        raise custom_optional.Conflict("This version is in use. Switch away from it first.")
    loaded = _load(conn, version)
    if loaded is not None:
        mine = {node.id for node in loaded[1]}
        others = {
            node.id
            for other in _digests(conn)
            if other != version and (kept := _load(conn, other))
            for node in kept[1]
        }
        stored = {row[0] for row in conn.execute("select id from syllabus_node where id glob 'custom-opt.*'")}
        if (mine - others) & stored:
            raise custom_optional.Conflict("Your study records still use topics from this version.")
    conn.execute("delete from setting where key=?", (VERSION_PREFIX + version,))
    if pointer.previous == version:
        _write(conn, POINTER_KEY, _Pointer(active=pointer.active))


def status(conn: sqlite3.Connection) -> OptionalStatusOut:
    pointer = _pointer(conn)
    versions: list[VersionOut] = []
    damaged = 0
    for version in _digests(conn):
        loaded = _load(conn, version)
        if loaded is None:
            damaged += 1
            continue
        stored, nodes = loaded
        versions.append(
            VersionOut(
                overlay_digest=version,
                saved_at=stored.saved_at,
                titles=[node.title for node in nodes if node.parent_id is None],
                node_count=len(nodes),
                active=pointer is not None and pointer.active == version,
            )
        )
    versions.sort(key=lambda v: v.saved_at, reverse=True)
    active = pointer.active if pointer else None
    return OptionalStatusOut(
        active=active,
        active_damaged=pointer is None or (active is not None and not any(v.active for v in versions)),
        previous=pointer.previous if pointer else None,
        can_roll_back=bool(pointer and pointer.can_roll_back),
        versions=versions,
        damaged=damaged,
    )
