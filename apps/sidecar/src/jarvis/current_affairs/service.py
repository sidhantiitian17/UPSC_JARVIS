"""Keep only headline metadata and order the offline digest deterministically."""

from __future__ import annotations

import sqlite3
from datetime import UTC, date, datetime, time, timedelta, timezone

from jarvis.current_affairs.feeds import Entry, Source
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.db.migrate import transaction

IST = timezone(timedelta(hours=5, minutes=30))


_PROVENANCE = """CASE WHEN EXISTS (
    SELECT 1 FROM ca_live_origin o WHERE o.source_id=e.source_id AND o.url_key=e.url_key
) THEN 'live_feed' ELSE 'owner_supplied_snapshot' END AS provenance"""


def save_entries(
    conn: sqlite3.Connection, source_id: str, entries: list[Entry], *, live: bool = False
) -> int:
    inserted = 0
    with transaction(conn):
        for entry in entries:
            cursor = conn.execute(
                """INSERT INTO current_affairs_entry (source_id, url_key, url, title, published_at)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT (source_id, url_key) DO NOTHING""",
                (source_id, entry.url_key, entry.url, entry.title, entry.published_at),
            )
            inserted += cursor.rowcount
            if live and cursor.rowcount:
                conn.execute("INSERT INTO ca_live_origin VALUES (?, ?)", (source_id, entry.url_key))
    return inserted


def list_entries(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date | None, limit: int
) -> list[dict[str, str]]:
    params: list[str | int] = list(sources)
    placeholders = ", ".join("?" for _ in sources)
    where = f"WHERE source_id IN ({placeholders})"
    if day is not None:
        first = datetime.combine(day, time.min, tzinfo=IST)
        last = first + timedelta(days=1)
        where += " AND published_at >= ? AND published_at < ?"
        params.extend(value.astimezone(UTC).isoformat(timespec="seconds") for value in (first, last))
    params.append(limit)
    rows = conn.execute(
        f"""
        SELECT source_id, url, title, published_at, {_PROVENANCE}
        FROM current_affairs_entry e {where}
        ORDER BY published_at DESC, url_key ASC, source_id ASC
        LIMIT ?
        """,
        params,
    )
    return [
        {
            **dict(row),
            "source_name": sources[row["source_id"]].name,
        }
        for row in rows
    ]


def syllabus_headlines(
    conn: sqlite3.Connection, sources: dict[str, Source], node_id: str, page: int, limit: int
) -> dict:
    node = conn.execute("SELECT title FROM syllabus_node WHERE id=?", (node_id,)).fetchone()
    if node is None:
        raise KeyError(node_id)
    placeholders = ", ".join("?" for _ in sources)
    where = f"""source_id IN ({placeholders}) AND EXISTS (
        SELECT 1 FROM link l WHERE l.src_type=? AND l.kind=? AND l.dst_type='node'
        AND l.dst_id=? AND l.src_id=e.source_id || ':' || e.url_key
    )"""
    params = (*sources, SOURCE_TYPE, LINK_KIND, node_id)
    total = conn.execute(f"SELECT count(*) FROM current_affairs_entry e WHERE {where}", params).fetchone()[0]
    rows = conn.execute(
        f"""SELECT source_id,url,title,published_at,{_PROVENANCE} FROM current_affairs_entry e WHERE {where}
        ORDER BY published_at DESC,url_key ASC,source_id ASC LIMIT ? OFFSET ?""",
        (*params, limit, (page - 1) * limit),
    ).fetchall()
    return {
        "node_id": node_id,
        "node_title": node["title"],
        "page": page,
        "limit": limit,
        "total": total,
        "has_more": page * limit < total,
        "items": [
            {
                **dict(row),
                "source_name": sources[row["source_id"]].name,
            }
            for row in rows
        ],
    }


def practice_queue(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date, page: int, limit: int
) -> dict:
    first = datetime.combine(day, time.min, tzinfo=IST)
    last = first + timedelta(days=1)
    bounds = tuple(value.astimezone(UTC).isoformat(timespec="seconds") for value in (first, last))
    placeholders = ", ".join("?" for _ in sources)
    where = f"""e.source_id IN ({placeholders}) AND e.published_at >= ? AND e.published_at < ?
        AND EXISTS (SELECT 1 FROM link l WHERE l.src_type=? AND l.kind=? AND l.dst_type='chunk'
        AND l.src_id=e.source_id || ':' || e.url_key)"""
    params = (*sources, *bounds, SOURCE_TYPE, LINK_KIND)
    total = conn.execute(f"SELECT count(*) FROM current_affairs_entry e WHERE {where}", params).fetchone()[0]
    rows = conn.execute(
        f"""SELECT source_id,url_key,url,title,published_at,{_PROVENANCE}
        FROM current_affairs_entry e WHERE {where}
        ORDER BY published_at DESC,url_key ASC,source_id ASC LIMIT ? OFFSET ?""",
        (*params, limit, (page - 1) * limit),
    ).fetchall()
    items = []
    for row in rows:
        found = conn.execute(
            """SELECT count(*) as total, coalesce(sum(
                CASE WHEN d.kind='pdf' AND d.scanned=0 AND c.id IS NOT NULL THEN 1 ELSE 0 END
            ),0) as indexed
            FROM link l LEFT JOIN chunk c ON cast(c.id AS text)=l.dst_id
            LEFT JOIN document d ON d.id=c.document_id
            WHERE l.src_type=? AND l.kind=? AND l.dst_type='chunk' AND l.src_id=?""",
            (SOURCE_TYPE, LINK_KIND, f"{row['source_id']}:{row['url_key']}"),
        ).fetchone()
        entry = dict(row)
        entry.pop("url_key")
        items.append(
            {
                **entry,
                "source_name": sources[row["source_id"]].name,
                "indexed_links": found["indexed"],
                "unresolved_links": found["total"] - found["indexed"],
            }
        )
    return {
        "day": day,
        "timezone": "Asia/Kolkata",
        "page": page,
        "limit": limit,
        "total": total,
        "has_more": page * limit < total,
        "items": items,
    }
