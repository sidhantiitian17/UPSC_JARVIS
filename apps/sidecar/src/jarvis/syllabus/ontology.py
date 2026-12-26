"""Syllabus ontology: YAML schema, loader, DB sync and nested tree (specs/syllabus-ontology.feature)."""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from jarvis.syllabus import optional_store, owner_review
from jarvis.syllabus.active_ontology import authority_write, loaded_intact, replace_loaded


# The same safe loader, in C where PyYAML has it: every start and reload reads some 700 nodes.
# Duplicate mapping keys are refused instead of silently keeping the last value: a repeated
# `id:`/`reviewed:` line must not quietly replace the one the owner read first.
class _Loader(getattr(yaml, "CSafeLoader", yaml.SafeLoader)):  # type: ignore[misc,valid-type]
    pass


def _mapping(loader: yaml.SafeLoader, node: yaml.MappingNode) -> dict:
    pairs = loader.construct_pairs(node, deep=True)
    seen: set = set()
    for key, _value in pairs:
        try:
            duplicate = key in seen
        except TypeError:  # unhashable key: the schema validation below names it
            continue
        if duplicate:
            raise ValueError(f"duplicate key {key!r}")
        seen.add(key)
    return dict(pairs)


_Loader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _mapping)

Kind = Literal["paper", "subject", "topic", "microtheme", "thinker", "concept"]
PACKAGED_SYLLABUS_FILES = tuple(
    f"{name}.yaml" for name in ("essay", "gs1", "gs2", "gs3", "gs4", "prelims", "sociology")
)
ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,79}$")


class OntologyError(ValueError):
    """The ontology files are invalid; the message names the file and node."""


class OntologyNode(BaseModel):
    # strict: `reviewed: yes`/`reviewed: 1`/`version: true` are wrong types, not truthy spellings.
    model_config = ConfigDict(extra="forbid", strict=True)

    id: str
    title: str
    kind: Kind
    paper: str | None = None
    # Same cap the owner-target route enforces; an unbounded int overflowed SQLite on sync.
    target_pages: int | None = Field(default=None, ge=0, le=5000)
    source: Literal["draft", "official", "owner"] = "draft"
    reviewed: bool = False
    children: list[OntologyNode] = Field(default_factory=list)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not ID_RE.match(v):
            raise ValueError("id must be lowercase letters, digits, '.', '_' or '-'")
        return v

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("title must not be empty")
        return v.strip()

    @model_validator(mode="after")
    def _draft_is_not_reviewed(self) -> OntologyNode:
        if self.reviewed and self.source == "draft":
            raise ValueError("reviewed content cannot have source 'draft'")
        return self


class OntologyFile(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1]
    nodes: list[OntologyNode]

    @field_validator("version", mode="before")
    @classmethod
    def _exact_version(cls, v: object) -> object:
        if type(v) is not int:  # strict Literal still lets `true` through as 1
            raise ValueError("version must be the integer 1")
        return v


@dataclass(frozen=True)
class FlatNode:
    id: str
    parent_id: str | None
    title: str
    kind: str
    paper: str | None
    sort_order: int
    target_pages: int | None
    reviewed: bool
    source: str


def _flatten(
    nodes: list[OntologyNode],
    parent: str | None,
    paper: str | None,
    out: list[FlatNode],
    seen: dict[str, str],
    file: str,
) -> None:
    for order, n in enumerate(nodes):
        if n.id in seen:
            raise OntologyError(f"{file}: duplicate id {n.id!r} (first defined in {seen[n.id]})")
        seen[n.id] = file
        eff_paper = n.paper or paper
        out.append(
            FlatNode(n.id, parent, n.title, n.kind, eff_paper, order, n.target_pages, n.reviewed, n.source)
        )
        _flatten(n.children, n.id, eff_paper, out, seen, file)


def _describe(e: ValidationError, file: str) -> str:
    parts = []
    for err in e.errors():
        loc = ".".join(str(p) for p in err["loc"])
        parts.append(f"{loc or 'node'}: {err['msg']}")
    return f"{file}: invalid ontology ({'; '.join(parts)})"


def load_ontology(directory: Path, *, required_files: tuple[str, ...] = ()) -> list[FlatNode]:
    # A missing/emptied directory must fail loudly: returning [] made reload (and a restart
    # pointing at the wrong folder) prune the whole stored syllabus and call it loaded.
    directory = Path(directory)
    if not directory.is_dir():
        raise OntologyError(f"Syllabus directory not found: {directory}")
    out: list[FlatNode] = []
    seen: dict[str, str] = {}
    paths = sorted(directory.glob("*.yaml"))
    if not paths:
        raise OntologyError(f"No syllabus YAML files in {directory}")
    missing = set(required_files) - {path.name for path in paths if path.is_file()}
    if missing:
        raise OntologyError(f"Missing packaged syllabus file: {sorted(missing)[0]}")
    for path in paths:
        try:
            raw = yaml.load(path.read_text(encoding="utf-8"), Loader=_Loader)
            parsed = OntologyFile.model_validate(raw)
        except (OSError, UnicodeError) as e:
            raise OntologyError(f"{path.name}: cannot read ontology ({e})") from e
        except yaml.YAMLError as e:
            raise OntologyError(f"{path.name}: not valid YAML ({e})") from e
        except ValidationError as e:
            raise OntologyError(_describe(e, path.name)) from e
        except ValueError as e:  # duplicate mapping key, from _mapping above
            raise OntologyError(f"{path.name}: invalid ontology ({e})") from e
        if path.name in required_files and not parsed.nodes:
            raise OntologyError(f"{path.name}: packaged syllabus must contain nodes")
        _flatten(parsed.nodes, None, None, out, seen, path.name)
    if not out:
        raise OntologyError(f"Syllabus files in {directory} contain no nodes")
    return out


def effective_nodes(conn: sqlite3.Connection, nodes: list[FlatNode]) -> list[FlatNode]:
    """File nodes, plus the owner's optional subject in use, with the owner's own choices on top."""
    optional = optional_store.active_nodes(conn)
    if optional and not {n.id for n in nodes} & {n.id for n in optional}:
        order: dict[str | None, int] = {None: len(nodes)}  # own papers go after the shipped ones
        merged = list(nodes)
        for n in optional:
            position = order.get(n.parent_id, 0)
            order[n.parent_id] = position + 1
            merged.append(
                FlatNode(n.id, n.parent_id, n.title, n.kind, n.paper, position, None, n.reviewed, n.source)
            )
        nodes = merged
    return owner_review.apply_choices(conn, nodes)


def sync_ontology(
    conn: sqlite3.Connection, nodes: list[FlatNode], *, force_generation: bool = False
) -> dict[str, int]:
    """Atomically update stored rows and the authoritative active local roster.

    `nodes` are the file nodes. The owner's saved choices are applied here, so every reload keeps them.
    """

    def apply() -> dict[str, int]:
        rotate = force_generation or not loaded_intact(conn)
        effective = effective_nodes(conn, nodes)
        stats = _sync_rows(conn, effective)
        replace_loaded(conn, effective, force_generation=rotate)
        return stats

    if conn.in_transaction:
        conn.execute("savepoint ontology_sync")
        try:
            stats = apply()
        except BaseException:
            conn.execute("rollback to ontology_sync")
            conn.execute("release ontology_sync")
            raise
        conn.execute("release ontology_sync")
        return stats
    with authority_write(conn):
        return apply()


def _sync_rows(conn: sqlite3.Connection, nodes: list[FlatNode]) -> dict[str, int]:
    """Upsert nodes; preserve absent linked rows but never admit them to the active roster."""
    for n in nodes:
        conn.execute(
            "insert into syllabus_node"
            "(id,parent_id,title,kind,paper,sort_order,target_pages,reviewed,source) "
            "values (?,?,?,?,?,?,?,?,?) on conflict(id) do update set parent_id=excluded.parent_id, "
            "title=excluded.title, kind=excluded.kind, paper=excluded.paper, sort_order=excluded.sort_order, "
            "target_pages=excluded.target_pages, reviewed=excluded.reviewed, source=excluded.source",
            (
                n.id,
                n.parent_id,
                n.title,
                n.kind,
                n.paper,
                n.sort_order,
                n.target_pages,
                int(n.reviewed),
                n.source,
            ),
        )
    wanted = {n.id for n in nodes}
    parents = {r["id"]: r["parent_id"] for r in conn.execute("select id,parent_id from syllabus_node")}
    linked = {
        r[0]
        for r in conn.execute(
            "select dst_id from link where dst_type='node' "
            "union select src_id from link where src_type='node'"
        )
    }
    protected: set[str] = set()
    for node_id in linked & parents.keys():
        cur: str | None = node_id
        while cur is not None and cur not in protected:
            protected.add(cur)
            cur = parents.get(cur)
    absent = set(parents) - wanted
    prune = absent - protected
    for node_id in prune:
        conn.execute(
            "delete from syllabus_node where id = ?", (node_id,)
        )  # cascade removes unprotected descendants
    return {"upserted": len(nodes), "pruned": len(prune), "kept_linked": len(absent & protected)}


def build_tree(conn: sqlite3.Connection) -> list[dict]:
    # sort_order is per-parent (each file's roots restart at 0), so ordering every row by it
    # interleaved roots from different files (a1, b1, a2). Roots keep insertion (file) order;
    # children keep their sort_order within the parent.
    rows = [dict(r) for r in conn.execute("select * from syllabus_node order by rowid")]
    by_id = {r["id"]: {**r, "reviewed": bool(r["reviewed"]), "children": []} for r in rows}
    roots: list[dict] = []
    for r in rows:
        node = by_id[r["id"]]
        parent = by_id.get(r["parent_id"]) if r["parent_id"] else None
        (parent["children"] if parent else roots).append(node)
    for node in by_id.values():
        node["children"].sort(key=lambda child: child["sort_order"])
    return roots
