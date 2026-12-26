"""Links from a topic to the earlier topics it needs: the drafted ones and what the owner decided.

The drafted links are package data. Decisions are rows of the `link` table between two syllabus nodes, so a
decision survives a new version of the drafted file, and an own link is simply a decision without a draft.
"""

from __future__ import annotations

import sqlite3
from functools import lru_cache
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

from jarvis.review.topic_evidence import Tree, load_tree

NEEDED, REJECTED = "needs", "needs-rejected"
_DECIDED = f"src_type='node' and dst_type='node' and kind in ('{NEEDED}','{REJECTED}')"

State = Literal["suggested", "confirmed", "own", "rejected"]
Decision = Literal["confirm", "reject", "undo", "add"]


class LinkRefused(ValueError):
    """The decision cannot be saved; the message is for the owner."""

    def __init__(self, message: str, status: int = 409) -> None:
        super().__init__(message)
        self.status = status


class _Need(BaseModel):
    model_config = ConfigDict(extra="forbid")
    node: str
    why: str = Field(min_length=10, max_length=160)


class _Entry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    topic: str
    needs: list[_Need] = Field(min_length=1, max_length=3)


class _File(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    links: list[_Entry]


class FoundationTopic(BaseModel):
    id: str
    title: str


class Edge(BaseModel):
    topic: str
    node: str
    why: str | None = Field(description="Reason of a drafted link; an own link has none")
    state: State


class TopicLink(BaseModel):
    topic: FoundationTopic
    needs: FoundationTopic
    paper: FoundationTopic
    why: str | None
    state: State


class TopicLinks(BaseModel):
    links: list[TopicLink]
    undecided: int


@lru_cache(maxsize=1)
def drafted() -> dict[tuple[str, str], str]:
    """(topic, earlier topic) -> why, in file order."""
    path = Path(__file__).with_name("links.yaml")
    # The C loader where PyYAML has it, as for the syllabus: this file is read once per start.
    loader = getattr(yaml, "CSafeLoader", yaml.SafeLoader)
    parsed = _File.model_validate(yaml.load(path.read_text(encoding="utf-8"), Loader=loader))
    return {(entry.topic, need.node): need.why for entry in parsed.links for need in entry.needs}


def edges(conn: sqlite3.Connection, tree: Tree) -> list[Edge]:
    """Every link between two topics of this syllabus, rejected ones included."""
    decided = {
        (r["src_id"], r["dst_id"]): r["kind"]
        for r in conn.execute(f"select src_id,dst_id,kind from link where {_DECIDED} order by rowid")
    }
    draft = drafted()
    found = []
    for topic, node in dict.fromkeys([*draft, *decided]):
        if topic not in tree.nodes or node not in tree.nodes:
            continue
        kind, why = decided.get((topic, node)), draft.get((topic, node))
        if why is None and kind == REJECTED:
            continue  # a rejected suggestion that a newer version no longer makes
        state: State = "suggested" if kind is None else "confirmed" if kind == NEEDED else "rejected"
        found.append(Edge(topic=topic, node=node, why=why, state="own" if why is None else state))
    return found


def needs(all_edges: list[Edge]) -> dict[str, list[Edge]]:
    """The links in use, by topic."""
    used: dict[str, list[Edge]] = {}
    for edge in all_edges:
        if edge.state != "rejected":
            used.setdefault(edge.topic, []).append(edge)
    return used


def as_topic(tree: Tree, node: str) -> FoundationTopic:
    return FoundationTopic(id=node, title=tree.title(node))


def listing(conn: sqlite3.Connection) -> TopicLinks:
    """Every link for the review panel, the ones the owner has not decided yet first."""
    tree = load_tree(conn)
    rows = [
        TopicLink(
            topic=as_topic(tree, edge.topic),
            needs=as_topic(tree, edge.node),
            paper=as_topic(tree, tree.path(edge.topic)[-1]),
            why=edge.why,
            state=edge.state,
        )
        for edge in edges(conn, tree)
    ]
    rows.sort(key=lambda row: row.state != "suggested")
    return TopicLinks(links=rows, undecided=sum(row.state == "suggested" for row in rows))


def _reaches(used: dict[str, list[Edge]], start: str, goal: str) -> bool:
    seen, todo = set(), [start]
    while todo:
        at = todo.pop()
        if at == goal:
            return True
        if at not in seen:
            seen.add(at)
            todo += [edge.node for edge in used.get(at, [])]
    return False


def decide(conn: sqlite3.Connection, tree: Tree, topic: str, node: str, decision: Decision) -> None:
    """Save one decision. The caller holds the transaction."""
    if topic not in tree.nodes or node not in tree.nodes:
        raise LinkRefused("That topic is not in the syllabus.", 404)
    every = edges(conn, tree)
    old = next((e for e in every if (e.topic, e.node) == (topic, node)), None)
    if decision == "add":
        if topic == node:
            raise LinkRefused("A topic cannot need itself.")
        if node in tree.path(topic) or topic in tree.path(node):
            raise LinkRefused("One of these topics is part of the other, so they cannot be linked.")
        if old is not None:
            raise LinkRefused(
                "You marked this link as not related. Undo that instead."
                if old.state == "rejected"
                else "These two topics are already linked."
            )
    elif old is None or (old.state == "own" and decision != "undo"):
        raise LinkRefused("There is no suggested link between these topics.", 404)
    elif old.state == "suggested" and decision == "undo":
        raise LinkRefused("There is nothing to undo for this link.")
    puts_in_use = decision == "add" or (old is not None and old.state == "rejected" and decision != "reject")
    if puts_in_use and _reaches(needs(every), node, topic):
        raise LinkRefused(
            f"This would close a loop: “{tree.title(node)}” already needs “{tree.title(topic)}”."
        )
    conn.execute(f"delete from link where {_DECIDED} and src_id=? and dst_id=?", (topic, node))
    if decision != "undo":
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('node',?,'node',?,?)",
            (topic, node, REJECTED if decision == "reject" else NEEDED),
        )


def count(conn: sqlite3.Connection) -> int:
    return conn.execute(f"select count(*) from link where {_DECIDED}").fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute(f"delete from link where {_DECIDED}")
