"""Link-based reader PYQ candidates; never infer topic or disclose a practice answer."""

from __future__ import annotations

import json
import sqlite3
from collections import Counter, defaultdict
from typing import Literal

from pydantic import BaseModel

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest
from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision
from jarvis.pyq.service import get_question
from jarvis.study.session_range import checked_pages
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster

MAX_QUESTIONS = 8
MAX_RANGE_MAPPINGS = 200
MAX_RANGE_LINKS = 128


class LinkedQuestion(BaseModel):
    id: str
    revision: Digest
    year: int
    paper: str
    number: int
    page: int
    stem: str
    source_url: str
    source_sha256: Digest


class RelevanceOut(BaseModel):
    status: Literal["no-mapping", "unverified-mapping", "ambiguous", "linked"]
    source: ComparedPassage
    node_id: str | None = None
    node_title: str | None = None
    mapping_revision: Digest | None = None
    questions: list[LinkedQuestion]


class RangeTopic(BaseModel):
    node_id: str
    title: str
    questions: int


class RangeOut(BaseModel):
    """How often a page range was asked. A question on two topics counts once in the total."""

    status: Literal["not-enough-data", "linked"]
    start_page: int
    end_page: int
    questions: int
    topics: list[RangeTopic]
    unverified_mappings: int
    """Owner mappings left out because the topic or the PDF changed."""
    ambiguous_mappings: int
    truncated: bool


def _mapped_nodes(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> list[sqlite3.Row]:
    # Historical locator settings must count toward ambiguity even after a
    # node was pruned from syllabus_node. Never silently choose a replacement.
    # CASE prevents json_extract from reading malformed or non-text values.
    prefix = source_reference.PREFIX
    return conn.execute(
        "select substr(s.key,?) as id,n.title from setting s "
        "left join syllabus_node n on n.id=substr(s.key,?) "
        "where substr(s.key,1,?)=? and case when typeof(s.value_json)='text' and json_valid(s.value_json) "
        "then json_extract(s.value_json,'$.document_id')=? "
        "and json_extract(s.value_json,'$.chunk_id')=? else 0 end "
        "order by s.key limit 2",
        (len(prefix) + 1, len(prefix) + 1, len(prefix), prefix, doc_id, chunk_id),
    ).fetchall()


def _questions(conn: sqlite3.Connection, node_id: str) -> list[LinkedQuestion]:
    rows = conn.execute(
        "select p.id from pyq p join pyq_tag t on t.pyq_id=p.id "
        "where t.node_id=? and t.status='accepted' and p.status='verified' "
        "and p.phase='prelims' and p.paper='gs-paper-1' and p.answer_source='owner-verified' "
        "and exists(select 1 from link l where l.src_type='pyq' and l.src_id=p.id "
        "and l.dst_type='node' and l.dst_id=t.node_id and l.kind='tag') "
        "order by p.year desc,p.number,p.id limit 64",
        (node_id,),
    ).fetchall()
    out = []
    for row in rows:
        try:
            q = get_question(conn, row["id"])
            if (
                owner_answer(q) is None
                or not isinstance(q["stem"], str)
                or not q["stem"].strip()
                or len(q["stem"]) > 2000
                or not isinstance(q["options"], list)
                or len(q["options"]) != len(CHOICES)
                or not all(isinstance(option, str) and option.strip() for option in q["options"])
            ):
                continue
            out.append(
                LinkedQuestion(
                    **{key: q[key] for key in LinkedQuestion.model_fields if key != "revision"},
                    revision=question_revision(q),
                )
            )
        except (TypeError, ValueError, KeyError):
            continue
        if len(out) >= MAX_QUESTIONS:
            break
    return out


def related(
    conn: sqlite3.Connection, doc_id: int, chunk_id: int, *, roster: CheckedRoster | None
) -> RelevanceOut:
    source = ComparedPassage.model_validate(annotations.preview(conn, doc_id, chunk_id))
    nodes = _mapped_nodes(conn, doc_id, chunk_id)
    if not nodes:
        return RelevanceOut(status="no-mapping", source=source, questions=[])
    if len(nodes) > 1:
        return RelevanceOut(status="ambiguous", source=source, questions=[])
    node = nodes[0]
    current = source_reference.read(conn, node["id"], roster=roster)
    if (
        current.status != "owner-mapped"
        or current.source is None
        or current.source.source_digest != source.source_digest
        or current.mapping_revision is None
    ):
        return RelevanceOut(status="unverified-mapping", source=source, questions=[])
    return RelevanceOut(
        status="linked",
        source=source,
        node_id=node["id"],
        node_title=node["title"],
        mapping_revision=current.mapping_revision,
        questions=_questions(conn, node["id"]),
    )


def in_range(
    conn: sqlite3.Connection, doc_id: int, sha: str, start: int, end: int, *, roster: CheckedRoster | None
) -> RangeOut:
    """Count distinct verified question IDs; expose only owner-mapped aggregate evidence."""
    chunks = {row["id"]: row for row in checked_pages(conn, doc_id, sha, start, end)}
    prefix = source_reference.PREFIX
    slots = ",".join("?" for _ in chunks)
    rows = conn.execute(
        "select substr(key,?) as node_id,value_json from setting "
        "where substr(key,1,?)=? and case when typeof(value_json)='text' and json_valid(value_json) "
        "then json_extract(value_json,'$.document_id')=? "
        f"and json_extract(value_json,'$.chunk_id') in ({slots}) else 0 end "
        "order by key limit ?",
        (len(prefix) + 1, len(prefix), prefix, doc_id, *chunks, MAX_RANGE_MAPPINGS + 1),
    ).fetchall()
    # A truncated mapping roster might hide a conflicting locator. Withhold the entire summary.
    if len(rows) > MAX_RANGE_MAPPINGS:
        return RangeOut(
            status="not-enough-data",
            start_page=start,
            end_page=end,
            questions=0,
            topics=[],
            unverified_mappings=0,
            ambiguous_mappings=0,
            truncated=True,
        )
    mappings = [(row["node_id"], json.loads(row["value_json"])) for row in rows]
    locations = Counter(record["chunk_id"] for _, record in mappings)
    verified = {}
    stale = ambiguous = 0
    for node_id, candidate in mappings:
        chunk_id = candidate["chunk_id"]
        if locations[chunk_id] > 1:
            ambiguous += 1
            continue
        revision = source_reference.node_revision(conn, node_id, roster=roster)
        record = source_reference.stored_mapping(conn, node_id)
        if (
            revision is None
            or record.get("version") != 2
            or record.get("chunk_id") != chunk_id
            or record.get("document_id") != doc_id
            or record.get("node_revision") != revision
            or record.get("source_digest") != annotations.verified_identity(chunks[chunk_id])["source_digest"]
        ):
            stale += 1
            continue
        node = conn.execute("select title from syllabus_node where id=?", (node_id,)).fetchone()
        if node is None or not isinstance(node["title"], str):
            stale += 1
            continue
        verified[node_id] = node["title"]

    counts = defaultdict(set)
    asked = set()
    links = []
    if verified:
        slots = ",".join("?" for _ in verified)
        links = conn.execute(
            "select p.id,t.node_id from pyq p join pyq_tag t on t.pyq_id=p.id "
            f"where t.node_id in ({slots}) and t.status='accepted' and p.status='verified' "
            "and p.phase='prelims' and p.paper='gs-paper-1' and p.answer_source='owner-verified' "
            "and exists(select 1 from link l where l.src_type='pyq' and l.src_id=p.id "
            "and l.dst_type='node' and l.dst_id=t.node_id and l.kind='tag') "
            "order by p.year desc,p.number,p.id,t.node_id limit ?",
            (*verified, MAX_RANGE_LINKS + 1),
        ).fetchall()
        for row in links[:MAX_RANGE_LINKS]:
            try:
                question = get_question(conn, row["id"])
                if owner_answer(question) is None or not question["stem"].strip():
                    continue
            except (TypeError, ValueError, KeyError, AttributeError):
                continue
            asked.add(row["id"])
            counts[row["node_id"]].add(row["id"])
    topics = [
        RangeTopic(node_id=node_id, title=title, questions=len(counts[node_id]))
        for node_id, title in verified.items()
    ]
    return RangeOut(
        status="linked" if topics else "not-enough-data",
        start_page=start,
        end_page=end,
        questions=len(asked),
        topics=sorted(topics, key=lambda topic: (-topic.questions, topic.title, topic.node_id)),
        unverified_mappings=stale,
        ambiguous_mappings=ambiguous,
        truncated=len(links) > MAX_RANGE_LINKS,
    )
