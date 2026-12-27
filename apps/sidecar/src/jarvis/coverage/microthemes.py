"""Which microthemes were read, recalled, tried in past questions and revised (specs/syllabus-cover.feature).

Read only, and it needs no AI. It says what was done, never what is mastered.
"""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.gate.evidence import checked_pass
from jarvis.review.topic_evidence import answers
from jarvis.syllabus import official
from jarvis.syllabus.active_ontology import checked_roster

UNIT_KINDS = ("microtheme", "concept", "thinker")
Status = Literal["untouched", "started", "covered"]


class CoverNode(BaseModel):
    id: str
    parent_id: str | None
    title: str
    kind: str
    reviewed: bool
    line: bool = Field(description="One line of UPSC's syllabus")
    unit: bool = Field(description="A microtheme with nothing smaller under it")
    status: Status
    read: int = Field(description="Units read here and below; 0 or 1 for a unit")
    recalled: int
    tried: int
    revised: int
    units: int
    covered: int
    started: int
    untouched: int
    covered_without_pyq: int = Field(description="Covered units that no past question is tagged to")
    pages: int = Field(description="Different book pages read, each once")
    pyq_tagged: int = Field(description="Different past questions tagged here and below")
    own_records: int = Field(description="Records on a heading itself, which count for no microtheme")


class CoverOut(BaseModel):
    available: bool
    roster_sha256: str | None
    nodes: list[CoverNode]


@dataclass
class _Records:
    pages: set[tuple[int, int]] = field(default_factory=set)
    sessions: int = 0
    recalled: int = 0
    tried: int = 0
    revised: int = 0
    tagged: set[str] = field(default_factory=set)

    @property
    def count(self) -> int:
        return self.sessions + self.tried + self.revised


def _mains_topics(conn: sqlite3.Connection, titles: dict[str, list[str]]) -> list[str]:
    """The topic of each submitted answer whose question was filed under a syllabus item."""
    found = []
    for row in conn.execute(
        "select bank_source_json from mains_attempt where status='submitted' and bank_source_json is not null"
    ):
        try:
            topic = json.loads(row[0])["topic"]
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(topic, str):
            same = titles.get(topic.casefold(), [])
            # A title that stands in two papers does not say which one was meant.
            found.append(same[0] if len(same) == 1 else topic)
    return found


def _records(conn: sqlite3.Connection, rows: list[sqlite3.Row], at: datetime) -> dict[str, _Records]:
    found: dict[str, _Records] = defaultdict(_Records)
    for s in conn.execute(
        "select l.dst_id as node,s.document_id,a.page as first,z.page as last,"
        f"coalesce({checked_pass('g')} and s.status='done',0) as passed "
        "from link l join study_session s on l.src_id=cast(s.id as text) "
        "left join chunk a on a.id=s.start_chunk_id left join chunk z on z.id=s.end_chunk_id "
        "left join gate_result g on g.session_id=s.id "
        "where l.src_type='session' and l.dst_type='node' and l.kind='tag' "
        "and (s.status in ('gate','done') or (s.status='skipped' and g.session_id is not null))"
    ):
        node = found[s["node"]]
        node.sessions += 1
        node.recalled += s["passed"]
        if s["first"] is not None and s["last"] is not None:
            node.pages.update((s["document_id"], page) for page in range(s["first"], s["last"] + 1))
    for answer in answers(conn, at):
        if answer.kind == "pyq":
            found[answer.node_id].tried += 1
        elif answer.kind == "review" and answer.correct:
            found[answer.node_id].revised += 1
    for r in conn.execute("select node_id,pyq_id from pyq_tag where status='accepted'"):
        found[r["node_id"]].tagged.add(r["pyq_id"])
    titles: dict[str, list[str]] = defaultdict(list)
    for r in rows:
        titles[r["title"].casefold()].append(r["id"])
    for node_id in _mains_topics(conn, titles):
        found[node_id].tried += 1
    return found


def _status(r: _Records) -> Status:
    if r.sessions and r.recalled and r.revised and (r.tried or not r.tagged):
        return "covered"
    return "started" if r.count else "untouched"


def cover(conn: sqlite3.Connection, *, available: bool, now: datetime | None = None) -> CoverOut:
    roster = checked_roster(conn, available=available)
    if roster is None:
        return CoverOut(available=False, roster_sha256=None, nodes=[])
    rows = conn.execute(
        "select n.id,n.parent_id,n.title,n.kind,n.reviewed from syllabus_node n "
        "join ontology_loaded_node a on a.node_id=n.id where a.generation=? order by n.sort_order,n.rowid",
        (roster.generation,),
    ).fetchall()
    records = _records(conn, rows, now or datetime.now(UTC))
    lines = {line.node for line in official.shipped().lines}
    children: dict[str | None, list[sqlite3.Row]] = defaultdict(list)
    for row in rows:
        children[row["parent_id"]].append(row)
    out: list[CoverNode] = []

    def visit(row: sqlite3.Row) -> tuple[CoverNode, set, set]:
        mine = records.get(row["id"]) or _Records()
        below = children.get(row["id"], [])
        unit = not below and row["kind"] in UNIT_KINDS
        status = _status(mine)
        node = CoverNode(
            id=row["id"],
            parent_id=row["parent_id"],
            title=row["title"],
            kind=row["kind"],
            reviewed=bool(row["reviewed"]),
            line=row["id"] in lines,
            unit=unit,
            status=status,
            read=int(unit and mine.sessions > 0),
            recalled=int(unit and mine.recalled > 0),
            tried=int(unit and mine.tried > 0),
            revised=int(unit and mine.revised > 0),
            units=int(unit),
            covered=int(unit and status == "covered"),
            started=int(unit and status == "started"),
            untouched=int(unit and status == "untouched"),
            covered_without_pyq=int(unit and status == "covered" and not mine.tried),
            pages=0,
            pyq_tagged=0,
            own_records=0 if unit else mine.count,
        )
        out.append(node)
        pages, tagged = set(mine.pages), set(mine.tagged)
        for child_row in below:
            child, child_pages, child_tagged = visit(child_row)
            pages |= child_pages
            tagged |= child_tagged
            for name in _SUMS:
                setattr(node, name, getattr(node, name) + getattr(child, name))
        node.pages, node.pyq_tagged = len(pages), len(tagged)
        if not unit:
            node.status = (
                "covered"
                if node.units and node.covered == node.units
                else "started"
                if node.covered or node.started or node.own_records
                else "untouched"
            )
        return node, pages, tagged

    for root in children.get(None, []):
        visit(root)
    return CoverOut(available=True, roster_sha256=roster.roster_sha256, nodes=out)


_SUMS = (
    "read",
    "recalled",
    "tried",
    "revised",
    "units",
    "covered",
    "started",
    "untouched",
    "covered_without_pyq",
)
