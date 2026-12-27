"""Read-only monthly pages from stored source metadata and explicit owner labels."""

from __future__ import annotations

import re
import sqlite3
import string
import unicodedata
from datetime import UTC, date, datetime, time
from typing import Literal

from pydantic import BaseModel

from jarvis.current_affairs import tracker
from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.current_affairs.service import IST

_ORDER = ("bill", "scheme", "index", "report", "other", None)
_ESCAPE = str.maketrans({character: "\\" + character for character in string.punctuation})


class MonthError(ValueError):
    """An invalid publication-month selection."""


class SyllabusLink(BaseModel):
    node_id: str
    title: str


class MonthlyEntry(BaseModel):
    source_id: str
    source_name: str
    title: str
    url: str
    published_at: str
    publication_date_ist: date
    provenance: Provenance
    category: tracker.Category | None
    syllabus_links: list[SyllabusLink]


class MonthlyOut(BaseModel):
    month: str
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    page: int
    limit: int
    position_start: int
    position_end: int
    total: int
    has_more: bool
    items: list[MonthlyEntry]
    markdown: str


def _bounds(month: str) -> tuple[str, str]:
    if not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", month):
        raise MonthError("Choose a publication month in YYYY-MM format.")
    if not 2 <= int(month[:4]) <= 9998:
        raise MonthError("Publication month is outside the supported range.")
    first = date.fromisoformat(month + "-01")
    end = date(first.year + 1, 1, 1) if first.month == 12 else date(first.year, first.month + 1, 1)

    def utc_bound(value: date) -> str:
        return datetime.combine(value, time.min, tzinfo=IST).astimezone(UTC).isoformat(timespec="seconds")

    return utc_bound(first), utc_bound(end)


def _publication_date_ist(published_at: object) -> date:
    """Saved rows carry canonical UTC seconds; anything else is unreadable, not a 500."""
    try:
        stamp = datetime.fromisoformat(published_at)  # type: ignore[arg-type]
        if stamp.utcoffset() is None or stamp.astimezone(UTC).isoformat(timespec="seconds") != published_at:
            raise ValueError
        return stamp.astimezone(IST).date()
    except (ValueError, TypeError, OverflowError):
        raise MonthError(
            "A saved headline date cannot be read; clear current affairs data in Privacy."
        ) from None


def _literal(value: str) -> str:
    """Normalize untrusted display data to a single Markdown text line."""
    plain = " ".join(
        "".join(ch for ch in value if ch.isspace() or not unicodedata.category(ch).startswith("C")).split()
    )
    return plain.translate(_ESCAPE)


def _code(value: str) -> str:
    """A source URL remains exact literal text, not Markdown link/image syntax."""
    ticks = max((len(match.group()) for match in re.finditer(r"`+", value)), default=0)
    fence = "`" * (ticks + 1)
    return f"{fence} {value} {fence}"


def _links(conn: sqlite3.Connection, identity: str) -> list[SyllabusLink]:
    rows = conn.execute(
        "select n.id,n.title from link l join syllabus_node n on n.id=l.dst_id "
        "where l.src_type=? and l.src_id=? and l.kind=? and l.dst_type='node' order by n.id",
        (SOURCE_TYPE, identity, LINK_KIND),
    )
    return [SyllabusLink(node_id=row["id"], title=row["title"]) for row in rows]


def _markdown(month: str, items: list[MonthlyEntry], total: int, start: int, end: int, page: int) -> str:
    coverage = (
        f"Saved entries {start}–{end} of {total}; page {page}."
        if items
        else f"No entries on page {page}; {total} saved in this month."
    )
    partial = (
        "This is not a complete month preview; only this page is included."
        if len(items) < total
        else "All currently saved entries for this month are included."
    )
    lines = [
        f"# Monthly headline review — {month} (IST)",
        "",
        coverage,
        partial,
        "Live local snapshot at load time, not a complete news record.",
        "Headline metadata only. Categories and syllabus links are owner choices, "
        "not verified article facts or legal status.",
        "Private notes, revisit dates and local passage excerpts are excluded.",
    ]
    for label in _ORDER:
        group = [item for item in items if item.category == label]
        if not group:
            continue
        lines.extend(["", f"## Owner category: {label}" if label is not None else "## Unclassified"])
        for item in group:
            lines.extend(
                [
                    f"- {_literal(item.title)}",
                    f"  - {_literal(item.source_name)} · {item.publication_date_ist.isoformat()} IST",
                    f"  - Origin: {'Live feed' if item.provenance == 'publisher_feed' else 'Local snapshot'}",
                    f"  - Source URL: {_code(item.url)}",
                ]
            )
            if item.syllabus_links:
                titles = "; ".join(_literal(link.title) for link in item.syllabus_links)
                lines.append(f"  - Owner-confirmed syllabus: {titles}")
    return "\n".join(lines) + "\n"


def review(
    conn: sqlite3.Connection, sources: dict[str, Source], month: str, page: int, limit: int
) -> MonthlyOut:
    first, end = _bounds(month)
    offset = (page - 1) * limit
    placeholders = ", ".join("?" for _ in sources)
    where = f"source_id IN ({placeholders}) AND published_at >= ? AND published_at < ?"
    params = (*sources, first, end)
    total = conn.execute(f"SELECT count(*) FROM current_affairs_entry WHERE {where}", params).fetchone()[0]
    rows = conn.execute(
        f"""
        SELECT source_id, url_key, url, title, published_at, {PROVENANCE_SQL}
        FROM current_affairs_entry e WHERE {where}
        ORDER BY published_at DESC, url_key ASC, source_id ASC LIMIT ? OFFSET ?
        """,
        (*params, limit, offset),
    ).fetchall()
    labels = tracker.owner_categories(conn)
    items = [
        MonthlyEntry(
            source_id=row["source_id"],
            source_name=sources[row["source_id"]].name,
            provenance=row["provenance"],
            title=row["title"],
            url=row["url"],
            published_at=row["published_at"],
            publication_date_ist=_publication_date_ist(row["published_at"]),
            category=labels.get(identity),
            syllabus_links=_links(conn, identity),
        )
        for row in rows
        for identity in [f"{row['source_id']}:{row['url_key']}"]
    ]
    start = offset + 1 if items else 0
    last = offset + len(items) if items else 0
    return MonthlyOut(
        month=month,
        page=page,
        limit=limit,
        position_start=start,
        position_end=last,
        total=total,
        has_more=bool(items) and last < total,
        items=items,
        markdown=_markdown(month, items, total, start, last, page),
    )
