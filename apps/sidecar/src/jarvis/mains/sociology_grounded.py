"""Owner-mapped Sociology local evidence scaffold; never factual attribution or grading."""

from __future__ import annotations

import sqlite3
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.library import annotations
from jarvis.library.compare import Digest
from jarvis.library.source_proof import local_source_path, verify_exact_chunks
from jarvis.mains.source_builder import NodeId
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster, active_node, digest

Paper = Literal["I", "II"]
Role = Literal["theory", "counterpoint", "indian-context"]
KINDS = {"thinker", "concept", "microtheme", "topic"}
PAPERS = {"soc1": ("SOC1", "I"), "soc2": ("SOC2", "II")}
MAX_NODES = 400


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Node(Closed):
    node_id: NodeId
    title: str
    paper: Paper
    kind: str
    reviewed: bool


class Catalogue(BaseModel):
    nodes: list[Node] = Field(max_length=MAX_NODES)


class Selection(Closed):
    role: Role
    node_id: NodeId


class PreviewIn(Closed):
    paper: Paper
    nodes: list[Selection] = Field(min_length=2, max_length=3)
    confirmed: bool

    @model_validator(mode="after")
    def unique(self) -> Self:
        roles = {row.role for row in self.nodes}
        if (
            len(roles) != len(self.nodes)
            or not {"theory", "indian-context"} <= roles
            or len({row.node_id for row in self.nodes}) != len(self.nodes)
        ):
            raise ValueError("Select distinct theory and Indian context, optionally counterpoint.")
        return self


class AppendIn(PreviewIn):
    receipt: Digest
    note: str = Field(min_length=1, max_length=600)

    @field_validator("note")
    @classmethod
    def readable(cls, note: str) -> str:
        if not note.strip() or any(ord(c) < 32 and c not in "\n\r\t" for c in note):
            raise ValueError("Review your own short note.")
        note.encode("utf-8", errors="strict")
        return note


class Evidence(Node):
    role: Role
    source: source_reference.SourceEvidence


class PreviewOut(Closed):
    paper: Paper
    receipt: Digest
    sources: list[Evidence] = Field(min_length=2, max_length=3)


class AppendOut(Closed):
    status: Literal["owner-note-only"] = "owner-note-only"
    append_text: str = Field(min_length=1, max_length=600)


def _node(conn: sqlite3.Connection, node_id: str, roster: CheckedRoster | None) -> Node | None:
    active = active_node(conn, node_id, roster=roster)
    if active is None or not 2 <= len(active.path) <= 32:
        return None
    root, leaf = active.path[0], active.path[-1]
    pair = PAPERS.get(root["node_id"])
    if pair is None or root["kind"] != "paper" or leaf["kind"] not in KINDS:
        return None
    code, paper = pair
    path_ids = tuple(part["node_id"] for part in active.path)
    marks = ",".join("?" for _ in path_ids)
    wrong = conn.execute(
        f"select 1 from syllabus_node where id in ({marks}) and (paper is null or paper!=?) limit 1",
        (*path_ids, code),
    ).fetchone()
    if wrong is not None:
        return None
    raw = conn.execute("select paper,reviewed from syllabus_node where id=?", (node_id,)).fetchone()
    root_row = conn.execute("select paper from syllabus_node where id=?", (root["node_id"],)).fetchone()
    if (
        raw is None
        or root_row is None
        or raw["paper"] != code
        or root_row["paper"] != code
        or raw["reviewed"] not in (0, 1)
        or len(leaf["title"]) > 1800
    ):
        return None
    return Node(
        node_id=node_id, title=leaf["title"], paper=paper, kind=leaf["kind"], reviewed=bool(raw["reviewed"])
    )


def _record(conn: sqlite3.Connection, node_id: str) -> tuple[dict, str]:
    raw = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)) from setting where key=?",
        (source_reference.PREFIX + node_id,),
    ).fetchone()
    if raw is None or raw[0] != "text" or type(raw[1]) is not int or not 0 < raw[1] <= 4096:
        raise Conflict
    record, revision, invalid = source_reference._record(conn, node_id)
    if invalid or revision is None or record.get("version") != 2 or not record.get("generation"):
        raise Conflict
    return record, revision


def catalogue(conn: sqlite3.Connection, roster: CheckedRoster | None) -> Catalogue:
    if roster is None:
        return Catalogue(nodes=[])
    rows = conn.execute(
        "select n.id from ontology_loaded_node a join syllabus_node n on n.id=a.node_id "
        "join setting s on s.key=?||n.id where a.generation=? and n.paper in ('SOC1','SOC2') "
        "order by n.paper,n.sort_order,n.id limit ?",
        (source_reference.PREFIX, roster.generation, MAX_NODES + 1),
    ).fetchall()
    if len(rows) > MAX_NODES:
        raise Conflict
    nodes = []
    for row in rows:
        node = _node(conn, row[0], roster)
        if node is None:
            continue
        try:
            _record(conn, node.node_id)
        except Conflict:
            continue
        nodes.append(node)
    return Catalogue(nodes=nodes)


def preview(
    conn: sqlite3.Connection,
    body: PreviewIn,
    roster: CheckedRoster | None,
    nonce: str,
    *,
    expected: str | None = None,
) -> PreviewOut:
    if not body.confirmed:
        raise ValueError
    staged = []
    seen = set()
    for selection in body.nodes:
        node = _node(conn, selection.node_id, roster)
        expected_paper = "II" if selection.role == "indian-context" else body.paper
        if node is None or node.paper != expected_paper:
            raise Conflict
        record, mapping_revision = _record(conn, node.node_id)
        node_revision = source_reference.node_revision(conn, node.node_id, roster=roster)
        if node_revision is None or node_revision != record["node_revision"]:
            raise Conflict
        args = (record["document_id"], record["chunk_id"])
        sizes = conn.execute(
            "select length(cast(c.text as blob)),length(cast(d.path as blob)) from chunk c "
            "join document d on d.id=c.document_id where c.document_id=? and c.id=?",
            args,
        ).fetchone()
        if sizes is None or not 0 < sizes[0] <= annotations.MAX_PASSAGE * 4 or not 0 < sizes[1] <= 4096:
            raise Conflict
        source = conn.execute(
            "select c.*,d.sha256,d.path,d.kind,d.scanned from chunk c join document d "
            "on d.id=c.document_id where c.document_id=? and c.id=?",
            args,
        ).fetchone()
        if source is None:
            raise Conflict
        row = dict(source)
        if (
            not 0 < len(row["text"]) <= annotations.MAX_PASSAGE
            or not row["text"].strip()
            or row["kind"] != "pdf"
            or row["scanned"]
        ):
            raise Conflict
        identity = (row["sha256"], row["page"], row["char_start"], row["char_end"])
        if identity in seen or any(
            identity[:2] == old[:2] and identity[2] < old[3] and old[2] < identity[3] for old in seen
        ):
            raise Conflict
        seen.add(identity)
        source_identity = annotations.verified_identity(row)
        if source_identity["source_digest"] != record["source_digest"]:
            raise Conflict
        proof = source_reference.SourceEvidence(
            **source_identity, node_revision=node_revision, mapping_revision=mapping_revision
        )
        staged.append((row, Evidence(**node.model_dump(), role=selection.role, source=proof)))
    receipt = digest(["sociology-grounded-v1", nonce, body.paper, [e.model_dump() for _, e in staged]])
    if expected is not None and receipt != expected:
        raise Conflict

    def fingerprints() -> list[tuple]:
        result = []
        for row, _ in staged:
            path = local_source_path(row["path"], canonical=True)
            info = path.lstat()
            result.append((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))
        return result

    try:
        before = fingerprints()
        if not verify_exact_chunks([row for row, _ in staged]) or before != fingerprints():
            raise Conflict
    except (OSError, ValueError, RuntimeError) as exc:
        raise Conflict from exc
    return PreviewOut(paper=body.paper, receipt=receipt, sources=[e for _, e in staged])


def append_check(
    conn: sqlite3.Connection, body: AppendIn, roster: CheckedRoster | None, nonce: str
) -> AppendOut:
    preview(conn, body, roster, nonce, expected=body.receipt)
    # Only the owner's own exact note is returned; no source text is supplied
    # to the draft editor and no attempt, model output, or score is written.
    return AppendOut(append_text=body.note)
