"""Syllabus topics suggested for a whole book. The owner accepts them; they never count as study."""

from __future__ import annotations

import re
import sqlite3
from collections import Counter
from math import log1p
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel

from jarvis.db.migrate import transaction
from jarvis.study.tagging import candidate_nodes, tag_passage_detailed

if TYPE_CHECKING:
    from jarvis.state import AppState

MAX_SUGGESTIONS = 3
SAMPLES = 24
SAMPLE_CHARS = 240
_COMMON = {"with", "from", "into", "their", "other", "these", "such", "between", "various", "india", "indian"}
_LINK = "src_type='document' and dst_type='node' and kind='tag'"


class BookTopic(BaseModel):
    document_id: int
    node_id: str
    title: str
    state: Literal["suggested", "accepted"]
    source: Literal["words", "local_model"] | None = None


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z]{4,}", text.lower()) if w not in _COMMON]


def by_words(title: str, texts: list[str], nodes: list[tuple[str, str]]) -> list[str]:
    """Nodes whose title words are mostly found, and found often, in the book."""
    counts = Counter(w for text in texts for w in _words(text))
    in_title = set(_words(title))
    scored = []
    for node_id, node_title in nodes:
        wanted = set(_words(node_title))
        if not wanted:
            continue
        found = {w for w in wanted if counts[w] >= 2 or w in in_title}
        share = len(found) / len(wanted)
        if share < 0.6:
            continue
        often = sum(log1p(counts[w]) for w in found) / len(wanted)
        scored.append((share * often * (1 + 3 * len(wanted & in_title) / len(wanted)), node_id))
    scored.sort(key=lambda s: (-s[0], s[1]))
    return [node_id for _, node_id in scored[:MAX_SUGGESTIONS]]


def _sample(title: str, texts: list[str]) -> str:
    step = max(1, len(texts) // SAMPLES)
    return "\n".join([title, *(t[:SAMPLE_CHARS] for t in texts[::step][:SAMPLES])])


def suggest(state: AppState, doc_id: int, *, ask_model: bool) -> None:
    """Store fresh suggestions. Do not hold `state.lock`: a local model may take a while."""
    with state.lock:
        doc = state.conn.execute("select title, sha256 from document where id=?", (doc_id,)).fetchone()
        if doc is None:
            raise KeyError(doc_id)
        texts = [
            r["text"]
            for r in state.conn.execute(
                "select text from chunk where document_id=? order by page, ordinal", (doc_id,)
            )
        ]
        nodes = [(c.id, c.title) for c in candidate_nodes(state.conn, _sample(doc["title"], texts))]
    ids, source = [], "words"
    if ask_model and texts:
        found, how = tag_passage_detailed(
            state.llm, state.conn, _sample(doc["title"], texts), lock=state.lock, prefer_model=True
        )
        if how == "llm":
            ids, source = found[:MAX_SUGGESTIONS], "local_model"
    if not ids:
        ids = by_words(doc["title"], texts, nodes)
    with state.lock, transaction(state.conn):
        # The book may have been removed meanwhile.
        if not state.conn.execute(
            "select 1 from document where id=? and sha256=?", (doc_id, doc["sha256"])
        ).fetchone():
            return
        state.conn.execute(
            "delete from document_topic_suggestion where document_id=? and dismissed=0", (doc_id,)
        )
        for node_id in ids:
            state.conn.execute(
                "insert or ignore into document_topic_suggestion(document_id,node_id,source) "
                f"select ?,?,? where not exists (select 1 from link where {_LINK} and src_id=? and dst_id=?)",
                (doc_id, node_id, source, str(doc_id), node_id),
            )


def listing(conn: sqlite3.Connection, doc_id: int | None = None) -> list[BookTopic]:
    rows = conn.execute(
        "select d.id as document_id, n.id as node_id, n.title, 'accepted' as state, null as source "
        f"from link l join document d on cast(d.id as text)=l.src_id join syllabus_node n on n.id=l.dst_id "
        f"where l.{_LINK.replace(' and ', ' and l.')} and (?1 is null or d.id=?1) "
        "union all select s.document_id, n.id, n.title, 'suggested', s.source "
        "from document_topic_suggestion s join syllabus_node n on n.id=s.node_id "
        "where s.dismissed=0 and (?1 is null or s.document_id=?1) order by 1, 4, 3",
        (doc_id,),
    )
    return [BookTopic(**dict(r)) for r in rows]


def decide(
    conn: sqlite3.Connection, doc_id: int, node_id: str, action: Literal["accept", "dismiss", "remove"]
) -> None:
    key = (doc_id, node_id)
    with transaction(conn):
        if action == "remove":
            done = conn.execute(
                f"delete from link where {_LINK} and src_id=? and dst_id=?", (str(doc_id), node_id)
            )
        elif action == "dismiss":
            done = conn.execute(
                "update document_topic_suggestion set dismissed=1 where document_id=? and node_id=?", key
            )
        else:
            done = conn.execute(
                "delete from document_topic_suggestion where document_id=? and node_id=? and dismissed=0 "
                "and exists (select 1 from syllabus_node n where n.id=node_id)",
                key,
            )
            if done.rowcount:
                conn.execute(
                    "insert or ignore into link(src_type,src_id,dst_type,dst_id,kind) "
                    "values ('document',?,'node',?,'tag')",
                    (str(doc_id), node_id),
                )
        if not done.rowcount:
            raise KeyError(key)
