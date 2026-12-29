"""Owner decisions about syllabus nodes: "I reviewed this" and target pages.

They live in `setting` rows, never in the YAML, and are laid over the file nodes inside
`sync_ontology`. A decision is tied to the exact title and kind the owner saw, so it lapses
(and is reported) when a node is reworded. Nothing here ever creates a decision by itself.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import replace
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

if TYPE_CHECKING:
    from jarvis.syllabus.ontology import FlatNode

PREFIX = "syllabus_owner_choice_v1:"
MAX_TARGET_PAGES = 5000
MAX_BATCH = 1000

NodeId = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class ReviewConflict(ValueError):
    """The syllabus no longer matches what the owner was shown."""


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    title: str = Field(min_length=1)
    kind: str = Field(min_length=1)
    reviewed_at: str | None = None
    target_pages: int | None = Field(default=None, ge=1, le=MAX_TARGET_PAGES)

    def fits(self, title: str, kind: str) -> bool:
        return (self.title, self.kind) == (title, kind)

    @property
    def empty(self) -> bool:
        return self.reviewed_at is None and self.target_pages is None


class ReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node_ids: list[NodeId] = Field(min_length=1, max_length=MAX_BATCH)
    reviewed: bool
    expected_roster_sha256: Digest


class TargetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_pages: int | None = Field(ge=1, le=MAX_TARGET_PAGES)
    expected_roster_sha256: Digest


class BranchNode(BaseModel):
    id: str
    parent_id: str | None
    title: str
    kind: str
    reviewed: bool
    source: str
    target_pages: int | None


class ReviewImpact(BaseModel):
    """Saved records tied to the current syllabus version; any review change asks for them again."""

    current_affairs_approvals: int
    source_references: int
    topic_schedules: int


class BranchOut(BaseModel):
    roster_sha256: str
    nodes: list[BranchNode]
    impact: ReviewImpact


class LapsedChoice(BaseModel):
    id: str
    saved_title: str
    current_title: str | None
    reason: Literal["title-changed", "node-removed"]
    was_reviewed: bool
    target_pages: int | None


class NextSubjectChunk(BaseModel):
    """One subject and everything under it: the next chunk for the owner to review."""

    id: str
    title: str
    total_nodes: int
    reviewed_nodes: int
    unreviewed_nodes: int


class PaperReviewProgress(BaseModel):
    paper: str
    title: str
    total_nodes: int
    reviewed_nodes: int
    unreviewed_nodes: int
    percent_reviewed: int
    subjects_total: int
    subjects_fully_reviewed: int
    next_subject: NextSubjectChunk | None


class OwnerStatus(BaseModel):
    available: bool
    roster_sha256: str | None
    total_nodes: int
    reviewed_nodes: int
    sociology_papers: list[PaperReviewProgress]
    lapsed: list[LapsedChoice]
    damaged: int


def load_choices(conn: sqlite3.Connection) -> tuple[dict[str, Choice], int]:
    """Readable choices by node id, and how many stored rows could not be read."""
    found: dict[str, Choice] = {}
    damaged = 0
    for row in conn.execute(
        "select key,value_json from setting where key glob ? order by key", (PREFIX + "*",)
    ):
        try:
            found[row["key"][len(PREFIX) :]] = Choice.model_validate_json(row["value_json"])
        except (ValidationError, TypeError, ValueError):
            damaged += 1
    return found, damaged


def _save(conn: sqlite3.Connection, node_id: str, choice: Choice) -> None:
    if choice.empty:
        conn.execute("delete from setting where key=?", (PREFIX + node_id,))
        return
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (PREFIX + node_id, json.dumps(choice.model_dump(), ensure_ascii=False)),
    )


def apply_choices(conn: sqlite3.Connection, nodes: list[FlatNode]) -> list[FlatNode]:
    """File nodes with the owner's live choices laid over them.

    The owner's review is what vouches for a draft, so its effective source becomes `owner`:
    a reviewed node never still says `draft`.
    """
    choices, _ = load_choices(conn)
    if not choices:
        return nodes
    out = []
    for node in nodes:
        choice = choices.get(node.id)
        if choice is not None and choice.fits(node.title, node.kind):
            if choice.reviewed_at is not None:
                node = replace(node, reviewed=True, source="owner" if node.source == "draft" else node.source)
            if choice.target_pages is not None:
                node = replace(node, target_pages=choice.target_pages)
        out.append(node)
    return out


def _active_rows(conn: sqlite3.Connection) -> dict[str, sqlite3.Row]:
    return {
        row["id"]: row
        for row in conn.execute(
            "select n.id,n.parent_id,n.title,n.kind,n.paper,n.sort_order,n.reviewed,n.source,"
            "n.target_pages "
            "from ontology_loaded_node a join syllabus_node n on n.id=a.node_id "
            "order by n.sort_order,n.rowid"
        )
    }


def impact(conn: sqlite3.Connection) -> ReviewImpact:
    def count(sql: str) -> int:
        return conn.execute(sql).fetchone()[0]

    return ReviewImpact(
        current_affairs_approvals=count(
            "select count(*) from ca_edition_binding where approved_at is not null"
        ),
        source_references=count("select count(*) from setting where key glob 'syllabus_source_ref:*'"),
        topic_schedules=count("select count(*) from setting where key='owner_topic_day_schedule_v1'"),
    )


def branch(conn: sqlite3.Connection, node_id: str, *, roster_sha256: str) -> BranchOut:
    """The node and everything under it, in tree order, as the owner must see it before deciding."""
    rows = _active_rows(conn)
    if node_id not in rows:
        raise KeyError(node_id)
    children: dict[str | None, list[str]] = {}
    for row in rows.values():
        children.setdefault(row["parent_id"], []).append(row["id"])
    ordered: list[str] = []
    todo = [node_id]
    while todo:
        current = todo.pop()
        ordered.append(current)
        todo.extend(reversed(children.get(current, [])))
    return BranchOut(
        roster_sha256=roster_sha256,
        nodes=[BranchNode(**{**dict(rows[i]), "reviewed": bool(rows[i]["reviewed"])}) for i in ordered],
        impact=impact(conn),
    )


def set_reviewed(conn: sqlite3.Connection, node_ids: Iterable[str], reviewed: bool) -> None:
    rows = _active_rows(conn)
    choices, _ = load_choices(conn)
    now = datetime.now(UTC).isoformat()
    for node_id in dict.fromkeys(node_ids):
        row = rows.get(node_id)
        if row is None:
            raise ReviewConflict(f"{node_id} is not in the active syllabus.")
        saved = choices.get(node_id)
        live = saved if saved is not None and saved.fits(row["title"], row["kind"]) else None
        if not reviewed and row["reviewed"] and (live is None or live.reviewed_at is None):
            raise ReviewConflict(f"{node_id} is marked reviewed in the syllabus file, not by you here.")
        if reviewed and row["reviewed"]:
            continue  # already reviewed; keep the original date
        _save(
            conn,
            node_id,
            Choice(
                title=row["title"],
                kind=row["kind"],
                reviewed_at=now if reviewed else None,
                target_pages=live.target_pages if live else None,
            ),
        )


def set_target(conn: sqlite3.Connection, node_id: str, target_pages: int | None) -> None:
    row = _active_rows(conn).get(node_id)
    if row is None:
        raise KeyError(node_id)
    saved = load_choices(conn)[0].get(node_id)
    live = saved if saved is not None and saved.fits(row["title"], row["kind"]) else None
    _save(
        conn,
        node_id,
        Choice(
            title=row["title"],
            kind=row["kind"],
            reviewed_at=live.reviewed_at if live else None,
            target_pages=target_pages,
        ),
    )


def forget_lapsed(conn: sqlite3.Connection, node_id: str) -> None:
    """Remove a choice that no longer applies. A live choice is only changed through review or target."""
    choice = load_choices(conn)[0].get(node_id)
    if choice is None:
        raise KeyError(node_id)
    row = _active_rows(conn).get(node_id)
    if row is not None and choice.fits(row["title"], row["kind"]):
        raise ReviewConflict("This choice is still in use.")
    conn.execute("delete from setting where key=?", (PREFIX + node_id,))


SOCIOLOGY_PAPERS = ("SOC1", "SOC2")


def _sociology_papers(rows: dict[str, sqlite3.Row]) -> list[PaperReviewProgress]:
    """Per-paper owner-review counts for Sociology, read-only.

    This only reports the reviewed flags already stored; it never sets one.
    The next chunk is the first subject, in syllabus order, whose subtree
    still has an unreviewed node, so the owner can review one subject at a
    time instead of a whole paper.
    """
    children: dict[str | None, list[str]] = {}
    for row in rows.values():
        children.setdefault(row["parent_id"], []).append(row["id"])

    def subtree_counts(root: str) -> tuple[int, int]:
        total = reviewed = 0
        seen: set[str] = set()
        todo = [root]
        while todo:
            node_id = todo.pop()
            if node_id in seen:  # a locally edited cycle must not hang the status call
                continue
            seen.add(node_id)
            row = rows[node_id]
            total += 1
            reviewed += bool(row["reviewed"])
            todo.extend(children.get(node_id, []))
        return total, reviewed

    papers = []
    for paper in SOCIOLOGY_PAPERS:
        members = [row for row in rows.values() if row["paper"] == paper]
        if not members:
            continue
        title = next((r["title"] for r in members if r["kind"] == "paper"), paper)
        reviewed = sum(bool(r["reviewed"]) for r in members)
        subjects = sorted(
            (r for r in members if r["kind"] == "subject"),
            key=lambda r: (r["sort_order"], r["id"]),
        )
        chunks = []
        for subject in subjects:
            total, done = subtree_counts(subject["id"])
            chunks.append(
                NextSubjectChunk(
                    id=subject["id"],
                    title=subject["title"],
                    total_nodes=total,
                    reviewed_nodes=done,
                    unreviewed_nodes=total - done,
                )
            )
        papers.append(
            PaperReviewProgress(
                paper=paper,
                title=title,
                total_nodes=len(members),
                reviewed_nodes=reviewed,
                unreviewed_nodes=len(members) - reviewed,
                percent_reviewed=int(100 * reviewed / len(members) + 0.5),
                subjects_total=len(chunks),
                subjects_fully_reviewed=sum(c.unreviewed_nodes == 0 for c in chunks),
                next_subject=next((c for c in chunks if c.unreviewed_nodes), None),
            )
        )
    return papers


def status(conn: sqlite3.Connection, *, roster_sha256: str | None) -> OwnerStatus:
    choices, damaged = load_choices(conn)
    if roster_sha256 is None:  # never call choices lapsed when the syllabus itself is not loaded
        return OwnerStatus(
            available=False,
            roster_sha256=None,
            total_nodes=0,
            reviewed_nodes=0,
            sociology_papers=[],
            lapsed=[],
            damaged=damaged,
        )
    rows = _active_rows(conn)
    lapsed = []
    for node_id, choice in choices.items():
        row = rows.get(node_id)
        if row is not None and choice.fits(row["title"], row["kind"]):
            continue
        lapsed.append(
            LapsedChoice(
                id=node_id,
                saved_title=choice.title,
                current_title=row["title"] if row is not None else None,
                reason="node-removed" if row is None else "title-changed",
                was_reviewed=choice.reviewed_at is not None,
                target_pages=choice.target_pages,
            )
        )
    return OwnerStatus(
        available=True,
        roster_sha256=roster_sha256,
        total_nodes=len(rows),
        reviewed_nodes=sum(bool(row["reviewed"]) for row in rows.values()),
        sociology_papers=_sociology_papers(rows),
        lapsed=lapsed,
        damaged=damaged,
    )
