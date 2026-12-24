"""Link-based reader PYQ candidates; never infer topic or disclose a practice answer."""

from __future__ import annotations

import sqlite3
from typing import Literal

from pydantic import BaseModel

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest
from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision
from jarvis.pyq.service import get_question
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster

MAX_QUESTIONS = 8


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
