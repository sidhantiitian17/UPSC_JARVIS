"""Daily triage over owner-linked stored IDs, not current-edition or article verification."""

from __future__ import annotations

import hashlib
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel

from jarvis.current_affairs.feeds import MAX_TITLE_CHARS, Source, canonical_article_url
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.current_affairs.service import IST

Classification = Literal["single", "multiple", "pending", "blocked"]
_MAX_TAGS = 10
_GROUP_NAMES = {
    "multiple": "Multiple stored owner-linked microthemes",
    "pending": "Needs review of stored microtheme links",
    "blocked": "Blocked source metadata",
}


class BriefMicrotheme(BaseModel):
    node_id: str
    title: str


class BriefEntry(BaseModel):
    entry_id: str
    source_id: str
    source_name: str
    title: str
    url: str | None
    published_at: str | None
    provenance: Literal["owner_supplied_snapshot"] = "owner_supplied_snapshot"
    classification: Classification
    edition_verified: Literal[False] = False
    edition_status: Literal["pending_reconfirmation", "no_stored_microtheme", "blocked_source"]
    microthemes: list[BriefMicrotheme]
    reviewed_microtheme_links: int | None
    other_node_links: int | None
    indexed_links: int | None
    unresolved_links: int | None


class BriefGroup(BaseModel):
    classification: Classification
    edition_verified: Literal[False] = False
    node_id: str | None
    title: str
    items: list[BriefEntry]


class BriefCounts(BaseModel):
    single: int
    multiple: int
    pending: int
    blocked: int


class StudyBriefOut(BaseModel):
    day: date
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    page: int
    limit: int
    total: int
    has_more: bool
    page_counts: BriefCounts
    edition_verified_count: Literal[0] = 0
    groups: list[BriefGroup]


def _valid(row: sqlite3.Row, source: Source, day: date) -> bool:
    try:
        if not all(isinstance(row[key], str) for key in ("url", "url_key", "published_at", "title")):
            return False
        normalized = canonical_article_url(source, row["url"])
        stamp = datetime.fromisoformat(row["published_at"])
        return (
            normalized == (row["url"], row["url_key"])
            and stamp.utcoffset() is not None
            and stamp.astimezone(UTC).isoformat(timespec="seconds") == row["published_at"]
            and stamp.astimezone(IST).date() == day
            and 0 < len(row["title"]) <= MAX_TITLE_CHARS
            and bool(row["title"].strip())
        )
    except (ValueError, TypeError, AttributeError, OverflowError):
        return False


def _entry(conn: sqlite3.Connection, sources: dict[str, Source], row: sqlite3.Row, day: date) -> BriefEntry:
    source = sources[row["source_id"]]
    identity = f"{source.id}:{row['url_key']}"
    entry_id = hashlib.sha256(identity.encode()).hexdigest()
    if not _valid(row, source, day):
        return BriefEntry(
            entry_id=entry_id,
            source_id=source.id,
            source_name=source.name,
            title="Stored metadata needs review",
            url=None,
            published_at=None,
            classification="blocked",
            edition_status="blocked_source",
            microthemes=[],
            reviewed_microtheme_links=None,
            other_node_links=None,
            indexed_links=None,
            unresolved_links=None,
        )

    # Count unresolved links too: absence of a current target isn't a false success.
    counts = conn.execute(
        """select
        coalesce(sum(case when l.dst_type='node' then 1 else 0 end),0) as nodes,
        coalesce(sum(case when l.dst_type='node' and n.kind='microtheme' and n.reviewed=1
          then 1 else 0 end),0) as microthemes,
        coalesce(sum(case when l.dst_type='chunk' then 1 else 0 end),0) as chunks,
        coalesce(sum(case when l.dst_type='chunk' and c.id is not null and d.kind='pdf' and d.scanned=0
          then 1 else 0 end),0) as indexed
        from link l left join syllabus_node n on l.dst_type='node' and n.id=l.dst_id
        left join chunk c on l.dst_type='chunk' and cast(c.id as text)=l.dst_id
        left join document d on d.id=c.document_id
        where l.src_type=? and l.src_id=? and l.kind=?""",
        (SOURCE_TYPE, identity, LINK_KIND),
    ).fetchone()
    stored = counts["microthemes"]
    # Ontology sync can retain absent linked IDs or overwrite their titles.
    # An owner-related edge is not a receipt for any current ontology edition.
    # Never truncate an ambiguous group and pretend the subset is all stored tags.
    microthemes = (
        [
            BriefMicrotheme(node_id=node["id"], title=node["title"])
            for node in conn.execute(
                """select n.id,n.title from link l join syllabus_node n on n.id=l.dst_id
            where l.src_type=? and l.src_id=? and l.kind=? and l.dst_type='node'
            and n.kind='microtheme' and n.reviewed=1 order by n.id limit ?""",
                (SOURCE_TYPE, identity, LINK_KIND, _MAX_TAGS),
            )
        ]
        if 0 < stored <= _MAX_TAGS
        else []
    )
    classification: Classification = (
        "single" if stored == 1 else "multiple" if 1 < stored <= _MAX_TAGS else "pending"
    )
    return BriefEntry(
        entry_id=entry_id,
        source_id=source.id,
        source_name=source.name,
        title=row["title"],
        url=row["url"],
        published_at=row["published_at"],
        classification=classification,
        edition_status="pending_reconfirmation" if stored else "no_stored_microtheme",
        microthemes=microthemes,
        reviewed_microtheme_links=stored,
        other_node_links=counts["nodes"] - stored,
        indexed_links=counts["indexed"],
        unresolved_links=counts["chunks"] - counts["indexed"],
    )


def study_brief(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date, page: int, limit: int
) -> StudyBriefOut:
    start = datetime.combine(day, time.min, tzinfo=IST)
    end = start + timedelta(days=1)
    bounds = tuple(at.astimezone(UTC).isoformat(timespec="seconds") for at in (start, end))
    placeholders = ", ".join("?" for _ in sources)
    where = f"source_id in ({placeholders}) and published_at>=? and published_at<?"
    params = (*sources, *bounds)
    total = conn.execute(f"select count(*) from current_affairs_entry where {where}", params).fetchone()[0]
    offset = (page - 1) * limit
    rows = conn.execute(
        f"""select source_id,url_key,url,title,published_at from current_affairs_entry where {where}
        order by published_at desc,url_key asc,source_id asc limit ? offset ?""",
        (*params, limit, offset),
    ).fetchall()
    grouped: dict[tuple[Classification, str | None], list[BriefEntry]] = defaultdict(list)
    counts = dict.fromkeys(("single", "multiple", "pending", "blocked"), 0)
    for row in rows:
        entry = _entry(conn, sources, row, day)
        node_id = entry.microthemes[0].node_id if entry.classification == "single" else None
        grouped[(entry.classification, node_id)].append(entry)
        counts[entry.classification] += 1
    groups = [
        BriefGroup(
            classification=classification,
            node_id=node_id,
            title=f"Stored owner link: {items[0].microthemes[0].title}"
            if node_id is not None
            else _GROUP_NAMES[classification],
            items=items,
        )
        for (classification, node_id), items in grouped.items()
    ]
    order = {"single": 0, "multiple": 1, "pending": 2, "blocked": 3}
    groups.sort(key=lambda group: (order[group.classification], group.title, group.node_id or ""))
    return StudyBriefOut(
        day=day,
        page=page,
        limit=limit,
        total=total,
        has_more=offset + len(rows) < total,
        page_counts=BriefCounts(**counts),
        groups=groups,
    )
