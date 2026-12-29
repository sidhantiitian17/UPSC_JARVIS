"""From the topics of a wrong answer to the earlier topic that is probably shaky, and what to read first."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.ask import search
from jarvis.foundations import graph
from jarvis.foundations.graph import FoundationTopic
from jarvis.review.topic_evidence import Answer, Tree, answers, load_tree

WINDOW = timedelta(days=90)
ENOUGH = 3
STEADY_PERCENT = 60
STEPS = 2
MAX_TOPICS = 6
MAX_READING = 2
EXCERPT = 240

Verdict = Literal["shaky", "untested", "steady"]
_ORDER: dict[Verdict, int] = {"shaky": 0, "untested": 1, "steady": 2}


class EarlierTopic(FoundationTopic):
    verdict: Verdict
    right: int
    total: int
    last_answer: datetime | None
    counted_in: FoundationTopic | None = Field(
        description="Set when only the wider topic around it has answers"
    )
    needed_by: FoundationTopic
    why: str | None
    state: graph.State


class FoundationPassage(BaseModel):
    document_id: int
    title: str
    page: int
    paragraph: int
    excerpt: str | None = Field(description="Left out in a review, where later cards may come from this page")
    text_source: Literal["ocr", "owner"] | None = None
    confidence: float | None = None


class FoundationReading(BaseModel):
    topic: FoundationTopic
    passage: FoundationPassage | None


class FoundationView(BaseModel):
    status: Literal["no_topic", "no_links", "shaky", "untested", "steady"]
    summary: str
    note: str | None = None
    topics: list[FoundationTopic]
    earlier: list[EarlierTopic] = []
    read_first: list[FoundationReading] = []


@dataclass(frozen=True)
class _Tally:
    right: int
    total: int
    last: datetime | None
    wider: str | None = None

    @property
    def verdict(self) -> Verdict:
        if self.total < ENOUGH:
            return "untested"
        return "shaky" if self.right * 100 < STEADY_PERCENT * self.total else "steady"


def _tally(found: list[Answer], inside: set[str], leave_out: set[str], wider: str | None = None) -> _Tally:
    # Oldest first, so the latest answer to a question replaces the earlier ones.
    latest = {a.item: a for a in found if a.node_id in inside and a.item not in leave_out}
    last = max((a.at for a in latest.values()), default=None)
    return _Tally(sum(a.correct for a in latest.values()), len(latest), last, wider)


def _evidence(tree: Tree, found: list[Answer], node: str, own_items: set[str]) -> _Tally:
    exact = _tally(found, tree.inside(node), set())
    parent = tree.nodes[node]["parent_id"]
    # A whole paper says nothing about one topic. The answers on the topic of the wrong question itself
    # would make its neighbour look shaky, so they are left out of the wider count.
    if exact.total or parent not in tree.nodes or tree.nodes[parent]["kind"] == "paper":
        return exact
    wider = _tally(found, tree.inside(parent), own_items, parent)
    return wider if wider.total else exact


def _walk(
    tree: Tree, used: dict[str, list[graph.Edge]], origins: list[str]
) -> tuple[dict[str, tuple[int, graph.Edge]], list[tuple[str, str]]]:
    """Earlier topics with their distance, and the topics whose links had to come from around them."""
    reached: dict[str, tuple[int, graph.Edge]] = {}
    borrowed: list[tuple[str, str]] = []
    for origin in origins:
        around = tree.path(origin)
        holder = next((n for n in around if n in used), None)
        if holder is None:
            continue
        if holder != origin:
            borrowed.append((origin, holder))
        at = [holder]
        for distance in range(1, STEPS + 1):
            step = [e for topic in at for e in used.get(topic, []) if e.node not in around]
            for edge in step:
                if edge.node not in reached or distance < reached[edge.node][0]:
                    reached[edge.node] = (distance, edge)
            at = [edge.node for edge in step]
    return reached, borrowed


def _counts(t: EarlierTopic) -> str:
    where = f", counted over the wider topic “{t.counted_in.title}”" if t.counted_in else ""
    return f"{t.right} of {t.total} right{where}"


def _summary(top: EarlierTopic) -> str:
    if top.verdict == "shaky":
        return f"Probably shaky: {top.title} ({_counts(top)})."
    if top.verdict == "untested":
        return f"Not enough answers to say which earlier topic is weak. Check this first: {top.title}."
    return "The earlier topics look steady, so the gap is probably in this topic itself."


def _excerpt(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= EXCERPT else text[:EXCERPT].rsplit(" ", 1)[0] + "…"


def _best_chunk(conn: sqlite3.Connection, tree: Tree, node: str) -> int | None:
    title = tree.title(node)
    found = search.find(conn, title, [])
    marks = ",".join("?" * len(inside := sorted(tree.inside(node))))
    read = conn.execute(
        "select a.id,a.document_id,a.page,a.ordinal,z.page as last_page,z.ordinal as last_ordinal "
        "from link l join study_session s on cast(s.id as text)=l.src_id "
        "join chunk a on a.id=s.start_chunk_id join chunk z on z.id=s.end_chunk_id "
        f"where l.src_type='session' and l.dst_type='node' and l.kind='tag' and l.dst_id in ({marks}) "
        "order by s.id desc limit 1",
        inside,
    ).fetchone()
    if read is not None:  # the owner said that these pages are about the topic
        first, last = (read["page"], read["ordinal"]), (read["last_page"], read["last_ordinal"])
        for p in found.passages:
            if p["document_id"] == read["document_id"] and first <= (p["page"], p["ordinal"]) <= last:
                return p["id"]
        return read["id"]
    # `strength` belongs to the best passage only, and passages come best first.
    return found.passages[0]["id"] if found.passages and found.strength >= search.STRONG else None


def _read_first(conn: sqlite3.Connection, tree: Tree, node: str, excerpt: bool) -> FoundationReading:
    chunk = _best_chunk(conn, tree, node)
    passage = None
    if chunk is not None:
        row = search.read_passages(conn, [chunk])[chunk]
        passage = FoundationPassage(
            document_id=row["document_id"],
            title=row["title"],
            page=row["page"],
            paragraph=row["ordinal"] + 1,
            excerpt=_excerpt(row["text"]) if excerpt else None,
            text_source=row.get("text_source"),
            confidence=row.get("confidence"),
        )
    return FoundationReading(topic=graph.as_topic(tree, node), passage=passage)


def find(
    conn: sqlite3.Connection, node_ids: list[str], now: datetime, *, excerpt: bool = True
) -> FoundationView:
    """Caller holds the lock."""
    tree = load_tree(conn)

    origins = [n for n in dict.fromkeys(node_ids) if n in tree.nodes]
    if not origins:
        return FoundationView(status="no_topic", summary="This question has no topic yet.", topics=[])
    topics = [graph.as_topic(tree, n) for n in origins]
    reached, borrowed = _walk(tree, graph.needs(graph.edges(conn, tree)), origins)
    if not reached:
        return FoundationView(
            status="no_links", summary="No earlier topic is linked to this one yet.", topics=topics
        )
    found = [a for a in answers(conn, now) if a.at >= now - WINDOW]
    own = set().union(*(tree.inside(n) for n in origins))
    own_items = {a.item for a in found if a.node_id in own}

    ranked = []
    for node, (distance, edge) in reached.items():
        tally = _evidence(tree, found, node, own_items)
        share = tally.right / tally.total if tally.verdict == "shaky" else 0
        ranked.append(((_ORDER[tally.verdict], share, distance), node, tally, edge))
    ranked.sort(key=lambda item: item[0])  # stable: the drafted order decides between equals
    earlier = [
        EarlierTopic(
            id=node,
            title=tree.title(node),
            verdict=tally.verdict,
            right=tally.right,
            total=tally.total,
            last_answer=tally.last,
            counted_in=graph.as_topic(tree, tally.wider) if tally.wider else None,
            needed_by=graph.as_topic(tree, edge.topic),
            why=edge.why,
            state=edge.state,
        )
        for _, node, tally, edge in ranked[:MAX_TOPICS]
    ]
    note = " ".join(
        f"“{tree.title(origin)}” has no links of its own, so those of “{tree.title(holder)}” are used."
        for origin, holder in borrowed
    )
    weak = [t for t in earlier if t.verdict != "steady"][:MAX_READING]
    return FoundationView(
        status=earlier[0].verdict,
        summary=_summary(earlier[0]),
        note=note or None,
        topics=topics,
        earlier=earlier,
        read_first=[_read_first(conn, tree, t.id, excerpt) for t in weak],
    )
