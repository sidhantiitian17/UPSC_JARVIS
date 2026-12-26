"""Where the owner last stopped reading a topic, so that work on it can begin on the right page."""

from __future__ import annotations

import sqlite3


def last_place(conn: sqlite3.Connection, node_id: str) -> tuple[int, int] | None:
    """Book and page of the newest session tagged with this topic or anything under it.

    `pre.polity` and `gs2.polity` are one subject to the owner, as in the planner.
    """
    stage = "." + node_id.rsplit(".", 1)[-1]
    row = conn.execute(
        "with recursive under(id) as (select id from syllabus_node where id=? or (kind='subject' and "
        "substr(id, -length(?)) = ? and exists(select 1 from syllabus_node where id=? and kind='subject')) "
        "union select n.id from syllabus_node n "
        "join under u on n.parent_id = u.id) "
        "select s.document_id, coalesce(e.page, b.page) as page from study_session s "
        "join link l on l.src_type='session' and l.src_id=cast(s.id as text) "
        "and l.dst_type='node' and l.kind='tag' join under u on u.id=l.dst_id "
        "left join chunk b on b.id=s.start_chunk_id left join chunk e on e.id=s.end_chunk_id "
        "where s.status != 'skipped' order by coalesce(s.ended_at, s.started_at) desc limit 1",
        (node_id, stage, stage, node_id),
    ).fetchone()
    return (row["document_id"], row["page"]) if row and row["page"] else None
