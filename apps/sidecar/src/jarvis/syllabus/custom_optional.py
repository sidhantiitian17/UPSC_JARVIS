"""Owner-supplied custom optional overlay: strict parsing and a read-only preview.

Saving, using and switching back live in `optional_store`.
"""

from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Collection
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator
from yaml.events import (
    AliasEvent,
    DocumentStartEvent,
    MappingEndEvent,
    MappingStartEvent,
    SequenceEndEvent,
    SequenceStartEvent,
)

from jarvis.syllabus.active_ontology import CheckedRoster, digest

MAX_TEXT = 64 * 1024
MAX_NODES = 128
MAX_EVENTS = 4096
MAX_PARSE_DEPTH = 14
ROOTS = {"custom-opt.paper1": "CUSTOM-OPT1", "custom-opt.paper2": "CUSTOM-OPT2"}
ID = re.compile(r"^custom-opt\.paper[12](?:\.[a-z0-9][a-z0-9_-]*)*$")
LEVELS = ("paper", "subject", "topic", "microtheme")


class Conflict(ValueError):
    pass


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    format: Literal["json", "yaml"]
    text: str = Field(min_length=1, max_length=MAX_TEXT)


class Node(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=300)
    kind: Literal["paper", "subject", "topic", "microtheme"]
    paper: Literal["CUSTOM-OPT1", "CUSTOM-OPT2"] | None = None
    source: Literal["owner"] = "owner"
    reviewed: Literal[False] = False
    children: list[Node] = Field(default_factory=list, max_length=MAX_NODES)

    @field_validator("reviewed", mode="before")
    @classmethod
    def owner_review_only(cls, value):
        if value is not False:
            raise ValueError("Imported nodes are unreviewed.")
        return value

    @field_validator("title")
    @classmethod
    def label(cls, value: str) -> str:
        if not value.strip() or any(ord(c) < 32 or ord(c) == 127 for c in value):
            raise ValueError("Node label must be nonempty plain text.")
        value.encode("utf-8", errors="strict")
        return value


class Overlay(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1]
    nodes: list[Node] = Field(min_length=2, max_length=2)

    @field_validator("version", mode="before")
    @classmethod
    def exact_version(cls, value):
        if type(value) is not int:
            raise ValueError("Version is an integer.")
        return value


class AddedNode(BaseModel):
    id: str
    parent_id: str | None
    title: str
    kind: Literal["paper", "subject", "topic", "microtheme"]
    paper: Literal["CUSTOM-OPT1", "CUSTOM-OPT2"]
    source: Literal["owner"] = "owner"
    reviewed: Literal[False] = False


class Impact(BaseModel):
    active_nodes: int
    active_node_links: int
    stored_source_reference_records: int
    stored_ca_approval_records: int
    stored_topic_schedule_collections: int
    stored_ca_practice_bindings: int


class Preview(BaseModel):
    status: Literal["preview-only"] = "preview-only"
    current_generation: str
    current_roster_digest: str
    overlay_digest: str
    added: list[AddedNode]
    added_count: int
    removed_count: int  # topics of the optional subject in use now that this document drops
    unchanged_count: int
    impact: Impact
    canonical_artifact: str


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if type(key) is not str or key in result:
            raise ValueError("Duplicate or non-string object key.")
        result[key] = value
    return result


def _nonfinite(_):
    raise ValueError("Non-finite number.")


class _StrictYaml(yaml.SafeLoader):
    pass


def _map(loader, node):
    return _unique(loader.construct_pairs(node, deep=True))


_StrictYaml.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _map)


def _yaml(text: str):
    level = documents = 0
    for count, event in enumerate(yaml.parse(text, Loader=yaml.SafeLoader), 1):
        if (
            count > MAX_EVENTS
            or isinstance(event, AliasEvent)
            or getattr(event, "anchor", None) is not None
            or getattr(event, "tag", None) is not None
        ):
            raise ValueError("YAML aliases, anchors, explicit tags and excess events are not supported.")
        if isinstance(event, DocumentStartEvent):
            documents += 1
            if documents != 1 or event.version is not None or event.tags:
                raise ValueError("Use one YAML document without directives.")
        if isinstance(event, (MappingStartEvent, SequenceStartEvent)):
            level += 1
            if level > MAX_PARSE_DEPTH:
                raise ValueError("YAML is too deeply nested.")
        if isinstance(event, (MappingEndEvent, SequenceEndEvent)):
            level -= 1
    return yaml.load(text, Loader=_StrictYaml)


def _json_depth(value):
    todo = [(value, 0)]
    count = 0
    while todo:
        item, depth = todo.pop()
        count += 1
        if count > MAX_EVENTS or depth > MAX_PARSE_DEPTH:
            raise ValueError("JSON structure exceeds the preview bound.")
        if isinstance(item, dict):
            todo.extend((v, depth + 1) for v in item.values())
        elif isinstance(item, list):
            todo.extend((v, depth + 1) for v in item)


def parse(body: Input) -> tuple[list[AddedNode], str]:
    if len(body.text.encode("utf-8", errors="strict")) > MAX_TEXT:
        raise ValueError("Custom optional document exceeds 64 KiB.")
    try:
        raw = (
            json.loads(body.text, object_pairs_hook=_unique, parse_constant=_nonfinite)
            if body.format == "json"
            else _yaml(body.text)
        )
        _json_depth(raw)
        overlay = Overlay.model_validate(raw)
    except (ValueError, TypeError, RecursionError, yaml.YAMLError, OverflowError):
        raise ValueError("Invalid bounded custom optional syllabus JSON/YAML.") from None
    if {n.id for n in overlay.nodes} != set(ROOTS):
        raise ValueError("Provide both reserved custom optional paper roots.")
    added: list[AddedNode] = []
    seen: set[str] = set()

    def walk(node: Node, parent: str | None, paper: str, level: int) -> dict:
        if (
            level >= len(LEVELS)
            or node.kind != LEVELS[level]
            or not ID.fullmatch(node.id)
            or node.id in seen
            or len(seen) >= MAX_NODES
            or (parent is None and node.paper != paper)
            or (
                parent is not None
                and (
                    not node.id.startswith(parent + ".")
                    or "." in node.id[len(parent) + 1 :]
                    or node.paper not in (None, paper)
                )
            )
            or (level < 2 and not node.children)
            or (level == 3 and node.children)
        ):
            raise ValueError("Custom optional tree has invalid IDs, hierarchy, duplicate nodes or bounds.")
        seen.add(node.id)
        added.append(AddedNode(id=node.id, parent_id=parent, title=node.title, kind=node.kind, paper=paper))
        canonical = node.model_dump(exclude={"children", "paper"}, exclude_none=True)
        if parent is None:
            canonical["paper"] = paper
        if node.children:
            canonical["children"] = [walk(child, node.id, paper, level + 1) for child in node.children]
        return canonical

    canonical = {"version": 1, "nodes": [walk(n, None, ROOTS[n.id], 0) for n in overlay.nodes]}
    artifact = json.dumps(canonical, ensure_ascii=False, indent=2)
    if len(artifact.encode("utf-8")) > MAX_TEXT:
        raise ValueError("Canonical custom optional artifact exceeds 64 KiB.")
    return added, artifact


def preview(
    conn: sqlite3.Connection,
    body: Input,
    *,
    roster: CheckedRoster,
    owned_ids: Collection[str] = (),
    active_ids: Collection[str] = (),
) -> Preview:
    """`owned_ids` belong to versions the owner saved here; `active_ids` to the one in use now."""
    added, artifact = parse(body)
    # No existing base/retained identity may be claimed by a preview, except the owner's own versions.
    occupied = {
        row[0]
        for row in conn.execute("select id from syllabus_node where cast(id as text) glob 'custom-opt.*'")
    }
    if occupied - set(owned_ids):
        raise Conflict(
            "Existing custom optional namespace is occupied. Automatic replacement is not supported."
        )
    active_nodes = conn.execute(
        "select count(*) from ontology_loaded_node where generation=?", (roster.generation,)
    ).fetchone()[0]

    def count(sql: str) -> int:
        return conn.execute(sql).fetchone()[0]

    impacts = Impact(
        active_nodes=active_nodes,
        active_node_links=conn.execute(
            "select count(*) from link l where (l.src_type='node' and exists "
            "(select 1 from ontology_loaded_node a where a.node_id=l.src_id and a.generation=?)) "
            "or (l.dst_type='node' and exists "
            "(select 1 from ontology_loaded_node a where a.node_id=l.dst_id and a.generation=?))",
            (roster.generation, roster.generation),
        ).fetchone()[0],
        stored_source_reference_records=count(
            "select count(*) from setting where cast(key as text) glob 'syllabus_source_ref:*'"
        ),
        stored_ca_approval_records=count(
            "select count(*) from ca_edition_binding where approved_at is not null"
        ),
        stored_topic_schedule_collections=count(
            "select count(*) from setting where cast(key as text)='owner_topic_day_schedule_v1'"
        ),
        stored_ca_practice_bindings=count(
            "select count(*) from setting where cast(key as text) glob 'ca_mains_binding_v1:*'"
        ),
    )
    return Preview(
        current_generation=roster.generation,
        current_roster_digest=roster.roster_sha256,
        overlay_digest=digest(["custom-optional-overlay-v1", json.loads(artifact)]),
        added=added,
        added_count=len(added),
        removed_count=len(set(active_ids) - {n.id for n in added}),
        unchanged_count=active_nodes - len(active_ids),
        impact=impacts,
        canonical_artifact=artifact,
    )
