"""Exact last-loaded local ontology roster; retained DB IDs are not its membership."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from secrets import token_hex
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from jarvis.syllabus.ontology import FlatNode

_HASH = re.compile(r"^[0-9a-f]{64}$")
_COLUMNS = ("id", "parent_id", "title", "kind", "paper", "sort_order", "target_pages", "reviewed", "source")


def valid_digest(value: object) -> bool:
    return isinstance(value, str) and _HASH.fullmatch(value) is not None


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _shape(row) -> list:  # noqa: ANN001
    return [int(row[key]) if key == "reviewed" else row[key] for key in _COLUMNS]


@contextmanager
def authority_write(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Narrow authority transaction whose commit is inside its error boundary."""
    if conn.in_transaction:
        raise RuntimeError("Unexpected pending transaction; reopen the local database.")
    conn.execute("begin immediate")
    try:
        yield conn
        conn.execute("commit")
    except BaseException:
        if conn.in_transaction:
            try:
                conn.execute("rollback")
            except sqlite3.Error:
                # Callers still report failure; a pending transaction blocks future authority writes.
                pass
        raise


def _hash_roster(rows: dict[str, list]) -> tuple[str, dict[str, str]]:
    lineage: dict[str, str] = {}
    for node_id in rows:
        visiting = set()
        path = []
        current = node_id
        while current is not None and current not in lineage:
            if current not in rows or current in visiting:
                raise ValueError("Invalid active ontology ancestry.")
            visiting.add(current)
            path.append(current)
            current = rows[current][1]
        parent = lineage.get(current)
        for key in reversed(path):
            parent = digest(["ontology-lineage-v1", parent, rows[key]])
            lineage[key] = parent
    return digest(["ontology-roster-v1", [rows[key] for key in sorted(rows)]]), lineage


def _roster(nodes: list[FlatNode]) -> tuple[str, dict[str, str]]:
    rows = {n.id: _shape(asdict(n)) for n in nodes}
    if len(rows) != len(nodes):
        raise ValueError("Duplicate active ontology ID.")
    return _hash_roster(rows)


def roster_digest(nodes: list[FlatNode]) -> str:
    """The digest these nodes would have as the active roster."""
    return _roster(nodes)[0]


@dataclass(frozen=True)
class CheckedRoster:
    generation: str
    roster_sha256: str


def checked_roster(conn: sqlite3.Connection, *, available: bool) -> CheckedRoster | None:
    """Validate the whole current roster once, from one joined SQLite snapshot."""
    if not available:
        return None
    columns = ",".join(f"n.{key}" for key in _COLUMNS)
    rows = conn.execute(
        f"select s.generation,s.roster_sha256,a.rowid as member_rowid,a.node_id as member_id,"
        f"a.generation as member_generation,"
        f"a.lineage_sha256,{columns} from ontology_loaded_state s "
        "left join ontology_loaded_node a on 1=1 "
        "left join syllabus_node n on n.id=a.node_id where s.slot=1"
    ).fetchall()
    if not rows:
        return None
    state = rows[0]
    if not all(valid_digest(state[key]) for key in ("generation", "roster_sha256")):
        return None
    members = [row for row in rows if row["member_rowid"] is not None]
    if any(
        not isinstance(row["member_id"], str)
        or row["id"] != row["member_id"]
        or row["member_generation"] != state["generation"]
        or not valid_digest(row["lineage_sha256"])
        for row in members
    ):
        return None
    try:
        roster, lineages = _hash_roster({row["id"]: _shape(row) for row in members})
    except (ValueError, TypeError):
        return None
    if roster != state["roster_sha256"] or lineages != {row["id"]: row["lineage_sha256"] for row in members}:
        return None
    return CheckedRoster(state["generation"], state["roster_sha256"])


def loaded_intact(conn: sqlite3.Connection) -> bool:
    """Pre-sync check: direct retained-row edits must not silently revive old approvals."""
    return checked_roster(conn, available=True) is not None


def replace_loaded(
    conn: sqlite3.Connection, nodes: list[FlatNode], *, force_generation: bool = False
) -> None:
    """Called only inside the same write transaction as the ontology sync."""
    if not conn.in_transaction:
        raise RuntimeError("Active ontology requires an atomic roster transaction.")
    roster, lineages = _roster(nodes)
    old = conn.execute("select generation,roster_sha256 from ontology_loaded_state where slot=1").fetchone()
    if old is not None and not force_generation and old["roster_sha256"] == roster:
        stored = {
            row["node_id"]: row["lineage_sha256"]
            for row in conn.execute(
                "select node_id,lineage_sha256 from ontology_loaded_node where generation=?",
                (old["generation"],),
            )
        }
        if stored == lineages:
            return
    conn.execute("delete from ontology_loaded_state")
    generation = token_hex(32)
    conn.execute("insert into ontology_loaded_state values(1,?,?)", (generation, roster))
    conn.executemany(
        "insert into ontology_loaded_node(node_id,generation,lineage_sha256) values(?,?,?)",
        [(node_id, generation, lineage) for node_id, lineage in lineages.items()],
    )


def invalidate_loaded(conn: sqlite3.Connection) -> None:
    """Destroy current authority; historical owner receipts cannot revive on recovery."""
    conn.execute("delete from ontology_loaded_state")


@dataclass(frozen=True)
class ActiveNode:
    generation: str
    roster_sha256: str
    lineage_sha256: str
    path: list[dict]


def active_node(
    conn: sqlite3.Connection,
    node_id: str,
    *,
    roster: CheckedRoster | None,
    kind: str | None = None,
    require_reviewed: bool = False,
) -> ActiveNode | None:
    if roster is None:
        return None
    state = conn.execute("select generation,roster_sha256 from ontology_loaded_state where slot=1").fetchone()
    if state is None or (state["generation"], state["roster_sha256"]) != (
        roster.generation,
        roster.roster_sha256,
    ):
        return None
    path = []
    visiting = set()
    current = node_id
    columns = ",".join(f"n.{key}" for key in _COLUMNS)
    while current is not None:
        if current in visiting:
            return None
        visiting.add(current)
        row = conn.execute(
            f"select {columns},a.lineage_sha256 from ontology_loaded_node a "
            "join syllabus_node n on n.id=a.node_id where a.node_id=? and a.generation=?",
            (current, state["generation"]),
        ).fetchone()
        if row is None:
            return None
        if not path and (
            (kind is not None and row["kind"] != kind) or (require_reviewed and row["reviewed"] != 1)
        ):
            return None
        path.append(row)
        current = row["parent_id"]
    lineage = None
    try:
        for row in reversed(path):
            lineage = digest(["ontology-lineage-v1", lineage, _shape(row)])
            if lineage != row["lineage_sha256"]:
                return None
    except (ValueError, TypeError):
        return None
    assert lineage is not None
    return ActiveNode(
        generation=state["generation"],
        roster_sha256=state["roster_sha256"],
        lineage_sha256=lineage,
        path=[{"node_id": row["id"], "title": row["title"], "kind": row["kind"]} for row in reversed(path)],
    )


def active_microtheme(
    conn: sqlite3.Connection, node_id: str, *, roster: CheckedRoster | None
) -> ActiveNode | None:
    return active_node(conn, node_id, roster=roster, kind="microtheme", require_reviewed=True)
