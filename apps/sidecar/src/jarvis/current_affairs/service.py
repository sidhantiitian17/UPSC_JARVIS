"""Keep only headline metadata and order the offline digest deterministically."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, time, timedelta, timezone

from jarvis.current_affairs.feeds import Entry, Source
from jarvis.current_affairs.origin import PROVENANCE_SQL
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.db.migrate import transaction

IST = timezone(timedelta(hours=5, minutes=30))
# Which saved headlines came from a live check, with the feed's own summary.
FETCHED_KEY = "ca_fetched_items_v1"
MAX_FETCHED = 1000


def load_setting(conn: sqlite3.Connection, key: str) -> dict:
    """Derived display data only: an unreadable value reads as empty and is replaced on the next save."""
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    try:
        value = json.loads(row[0]) if row is not None else {}
    except (ValueError, TypeError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def save_setting(conn: sqlite3.Connection, key: str, value: dict) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, json.dumps(value, ensure_ascii=False, separators=(",", ":"))),
    )


def insert_entries(
    conn: sqlite3.Connection, source_id: str, entries: list[Entry], *, publisher: bool = False
) -> int:
    """Caller owns the transaction."""
    inserted = 0
    for entry in entries:
        cursor = conn.execute(
            """INSERT INTO current_affairs_entry (source_id, url_key, url, title, published_at)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT (source_id, url_key) DO NOTHING""",
            (source_id, entry.url_key, entry.url, entry.title, entry.published_at),
        )
        inserted += cursor.rowcount
        if publisher and cursor.rowcount:
            conn.execute("INSERT INTO ca_live_origin VALUES (?, ?)", (source_id, entry.url_key))
    return inserted


def save_entries(conn: sqlite3.Connection, source_id: str, entries: list[Entry]) -> int:
    with transaction(conn):
        return insert_entries(conn, source_id, entries)


def remember_fetched(conn: sqlite3.Connection, source_id: str, entries: list[Entry], seen: str) -> None:
    """Keep the newest 1,000 per source; an older headline then reads as a plain saved one."""
    stored = load_setting(conn, FETCHED_KEY)
    known = stored.get(source_id)
    known = known if isinstance(known, dict) else {}
    for entry in entries:
        # A re-check is the newest sighting: refresh a corrected summary (keeping
        # the old one if this sighting has none) and move it behind older rows,
        # so the cap below evicts by last sighting, not first.
        previous = known.pop(entry.url_key, None)
        summary = entry.summary
        if summary is None and isinstance(previous, dict):
            summary = previous.get("summary") if isinstance(previous.get("summary"), str) else None
        known[entry.url_key] = {"summary": summary, "seen": seen}
    stored[source_id] = dict(list(known.items())[-MAX_FETCHED:])
    save_setting(conn, FETCHED_KEY, stored)


def _headline(fetched: dict, sources: dict[str, Source], row: sqlite3.Row) -> dict:
    fields = dict(row)
    fields.pop("url_key")
    known = fetched.get(row["source_id"])
    item = known.get(row["url_key"]) if isinstance(known, dict) else None
    summary = item.get("summary") if isinstance(item, dict) else None
    fields["summary"] = (
        summary if isinstance(summary, str) and row["provenance"] == "publisher_feed" else None
    )
    return {**fields, "source_name": sources[row["source_id"]].name}


def list_entries(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date | None, limit: int
) -> list[dict]:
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
        SELECT source_id, url_key, url, title, published_at, {PROVENANCE_SQL}
        FROM current_affairs_entry e {where}
        ORDER BY published_at DESC, url_key ASC, source_id ASC
        LIMIT ?
        """,
        params,
    )
    fetched = load_setting(conn, FETCHED_KEY)
    return [_headline(fetched, sources, row) for row in rows]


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
        f"""SELECT source_id,url_key,url,title,published_at,{PROVENANCE_SQL}
        FROM current_affairs_entry e WHERE {where}
        ORDER BY published_at DESC,url_key ASC,source_id ASC LIMIT ? OFFSET ?""",
        (*params, limit, (page - 1) * limit),
    ).fetchall()
    fetched = load_setting(conn, FETCHED_KEY)
    return {
        "node_id": node_id,
        "node_title": node["title"],
        "page": page,
        "limit": limit,
        "total": total,
        "has_more": page * limit < total,
        "items": [_headline(fetched, sources, row) for row in rows],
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
        f"""SELECT source_id,url_key,url,title,published_at,{PROVENANCE_SQL}
        FROM current_affairs_entry e WHERE {where}
        ORDER BY published_at DESC,url_key ASC,source_id ASC LIMIT ? OFFSET ?""",
        (*params, limit, (page - 1) * limit),
    ).fetchall()
    items = []
    fetched = load_setting(conn, FETCHED_KEY)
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
        items.append(
            {
                **_headline(fetched, sources, row),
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
