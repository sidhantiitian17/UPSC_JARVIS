"""Paper-specific discovery using only the local question corpus and accepted tags."""

import sqlite3

from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import _row

# Guard JSON functions themselves: SQL predicate evaluation order need not short-circuit.
_SAFE_OPTIONS = "case when json_valid(p.options_json) then p.options_json else 'null' end"
_BASE = (
    "p.phase = 'prelims' and p.paper = ? and p.status != 'failed' and trim(p.stem) != '' "
    f"and json_type({_SAFE_OPTIONS}) = 'array' "
    f"and not exists (select 1 from json_each({_SAFE_OPTIONS}) where type != 'text')"
)

# UNION, not UNION ALL, makes traversal safe if a locally edited ontology has a cycle.
_NODES = (
    """
with recursive accepted(node_id) as (
  select t.node_id from pyq_tag t join pyq p on p.id = t.pyq_id
  where t.status = 'accepted' and """
    + _BASE
    + """
  union
  select n.parent_id from accepted a join syllabus_node n on n.id = a.node_id
  where n.parent_id is not null
)
select n.id, n.title, n.kind from syllabus_node n join accepted a on a.node_id = n.id
where n.kind in ('subject', 'topic', 'microtheme')
order by case n.kind when 'subject' then 1 when 'topic' then 2 else 3 end, lower(n.title), n.id
"""
)

_DESCENDANTS = """
with recursive matching_nodes(id) as (
  select id from syllabus_node where id = ?
  union
  select n.id from matching_nodes m join syllabus_node n on n.parent_id = m.id
),
"""


class UnsupportedFacet(ValueError):
    pass


def selection(
    conn: sqlite3.Connection, *, paper: str, year: int | None, node: str | None
) -> tuple[str, list[str], list[str | int], list[dict]]:
    """Common SQL constraints for the explorer and the mock's eligible subset."""
    nodes = [dict(row) for row in conn.execute(_NODES, (paper,))]
    conditions = [_BASE]
    args: list[str | int] = [paper]
    prefix = "with "
    if node is not None:
        if not any(n["id"] == node for n in nodes):
            raise UnsupportedFacet("This syllabus filter has no accepted tags in the selected paper.")
        prefix = _DESCENDANTS
        args.insert(0, node)
        conditions.append(
            "exists (select 1 from pyq_tag t join matching_nodes m on m.id = t.node_id "
            "where t.pyq_id = p.id and t.status = 'accepted')"
        )

    if year is not None:
        conditions.append("p.year = ?")
        args.append(year)

    return prefix, conditions, args, nodes


def explore(
    conn: sqlite3.Connection,
    *,
    paper: str,
    query: str,
    year: int | None,
    node: str | None,
    limit: int,
    offset: int,
) -> dict:
    prefix, conditions, args, nodes = selection(conn, paper=paper, year=year, node=node)
    year_sql = f"select distinct year from pyq p where {_BASE} order by year desc"
    years = [row[0] for row in conn.execute(year_sql, (paper,))]
    query = query.strip()
    if query:
        conditions.append(
            "(instr(lower(p.stem), lower(?)) > 0 or exists ("
            f"select 1 from json_each({_SAFE_OPTIONS}) opt "
            "where opt.type = 'text' and instr(lower(opt.value), lower(?)) > 0))"
        )
        args.extend([query, query])

    where = " and ".join(conditions)
    # Count and page share a single SQLite snapshot, even during a concurrent import.
    rows = conn.execute(
        f"{prefix}matched as (select p.* from pyq p where {where}), "
        "paged as (select * from matched order by year desc, number, id limit ? offset ?) "
        "select totals.total, paged.* from (select count(*) as total from matched) totals "
        "left join paged on 1 order by paged.year desc, paged.number, paged.id",
        (*args, limit, offset),
    ).fetchall()
    total = rows[0]["total"]
    items = []
    for row in rows:
        if row["id"] is None:  # count still exists on an empty or beyond-the-end page
            continue
        q = _row(row)
        items.append(
            {
                "id": q["id"],
                "paper": q["paper"],
                "year": q["year"],
                "number": q["number"],
                "stem": q["stem"],
                "revision": question_revision(q),
            }
        )
    return {"total": total, "years": years, "nodes": nodes, "items": items}
