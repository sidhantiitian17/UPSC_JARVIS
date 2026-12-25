"""Honest coverage: only pages that were read AND remembered (passed gate) count, weighted by retention."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from jarvis.gate.evidence import MIN_SOURCE_QUESTIONS, checked_pass
from jarvis.review.fsrs_service import eligible_queue_count
from jarvis.review.fsrs_service import stats as review_stats
from jarvis.syllabus.active_ontology import checked_roster
from jarvis.syllabus.owner_review import PREFIX, load_choices

HEATMAP_DAYS = 84
WEEK_DAYS = 7


Pages = dict[tuple[int, int], int]  # (document, page) -> best retention percent


def _pages_by_node(conn: sqlite3.Connection) -> tuple[dict[str, Pages], dict[str, int]]:
    """Per node: verified pages (each (document, page) once, at its best retention) and session count."""
    sessions = conn.execute(
        "select s.id, s.document_id, cs.page as first_page, ce.page as last_page, r.retention_pct "
        "from study_session s join gate_result r on r.session_id = s.id "
        "join chunk cs on cs.id = s.start_chunk_id join chunk ce on ce.id = s.end_chunk_id "
        f"where {checked_pass('r')} and s.status = 'done'"
    ).fetchall()
    tags: dict[int, list[str]] = defaultdict(list)
    for r in conn.execute(
        "select src_id, dst_id from link where src_type='session' and dst_type='node' and kind='tag'"
    ):
        tags[int(r["src_id"])].append(r["dst_id"])

    pages: dict[str, Pages] = defaultdict(dict)
    counts: dict[str, int] = defaultdict(int)
    for s in sessions:
        for node_id in tags.get(s["id"], []):
            counts[node_id] += 1
            best = pages[node_id]
            for page in range(s["first_page"], s["last_page"] + 1):
                key = (s["document_id"], page)
                best[key] = max(best.get(key, 0), s["retention_pct"])
    return dict(pages), dict(counts)


def heatmap_nodes(conn: sqlite3.Connection, *, available: bool) -> list[dict]:
    """Current roster and owner targets only; historical checked receipts, not mastery."""
    if not available or conn.execute(
        "select 1 from ontology_loaded_node limit 1 offset 2000"
    ).fetchone():
        return []
    roster = checked_roster(conn, available=available)
    if roster is None:
        return []
    if conn.execute(
        "select 1 from setting where key glob ? limit 1 offset 4000", (PREFIX + "*",)
    ).fetchone():
        return []
    choices, _ = load_choices(conn)
    rows = [dict(r) for r in conn.execute(
        "select n.id,n.parent_id,n.title,n.kind,n.target_pages from syllabus_node n "
        "join ontology_loaded_node a on n.id=a.node_id where a.generation=? order by n.rowid",
        (roster.generation,),
    )]
    ids = {r["id"] for r in rows}
    for row in rows:
        choice = choices.get(row["id"])
        if (
            not choice
            or not choice.fits(row["title"], row["kind"])
            or choice.target_pages != row["target_pages"]
        ):
            row["target_pages"] = None
    pages: dict[str, Pages] = defaultdict(dict)
    counts: dict[str, int] = defaultdict(int)
    work = 0
    now = datetime.now(UTC)
    for row in conn.execute(
        "select s.document_id,cs.page as first,ce.page as last,d.page_count,r.total,r.correct,"

        "r.retention_pct,case when length(cast(l.dst_id as blob))<=80 "
        "then cast(l.dst_id as blob) end as tag,s.started_at,s.ended_at,r.finished_at,s.focused_seconds "
        "from study_session s join gate_result r on r.session_id=s.id "
        "join document d on d.id=s.document_id "
        "join chunk cs on cs.id=s.start_chunk_id and cs.document_id=s.document_id "
        "join chunk ce on ce.id=s.end_chunk_id and ce.document_id=s.document_id "
        "join link l on l.src_type='session' and l.src_id=cast(s.id as text) "
        "and l.dst_type='node' and l.kind='tag' "
        f"where {checked_pass('r')} and s.status='done' limit 20001"
    ):
        work += 1
        if work > 20000:
            return []
        first, last, size, total, correct, pct, tag, start, end, finished, focused = tuple(row)[1:]
        if not all(type(v) is int for v in (first, last, size, total, correct, pct, focused)):
            continue
        if not (
            1 <= first <= last <= size and last - first < 500
            and MIN_SOURCE_QUESTIONS <= total <= 100 and 0 <= correct <= total
            and correct * 100 >= 70 * total and pct == round(correct * 100 / total)
        ):
            continue
        try:
            stamps = [datetime.fromisoformat(value) for value in (start, end, finished)]
            if not all(stamp.utcoffset() is not None for stamp in stamps):
                continue
            if not (
                stamps[0] <= stamps[1] <= stamps[2] <= now
                and 0 < focused <= min((stamps[1] - stamps[0]).total_seconds(), 86400)
            ):
                continue
            node_id = tag.decode("utf-8") if tag is not None and len(tag) <= 80 else None
        except (ValueError, TypeError):
            continue
        if node_id not in ids:
            continue
        work += last - first + 1
        if work > 20000:
            return []
        counts[node_id] += 1
        for page in range(first, last + 1):
            key = (row["document_id"], page)
            pages[node_id][key] = max(pages[node_id].get(key, 0), pct)
    children: dict[str | None, list[dict]] = defaultdict(list)
    for row in rows:
        children[row["parent_id"]].append(row)
    out: dict[str, dict] = {}

    def visit(row: dict) -> Pages:
        node_id = row["id"]
        distinct = dict(pages.get(node_id, {}))
        sessions = counts.get(node_id, 0)
        for child in children.get(node_id, []):
            for key, value in visit(child).items():
                distinct[key] = max(distinct.get(key, 0), value)
            sessions += out[child["id"]]["sessions"]
        units = sum(distinct.values()) / 100
        target = row["target_pages"]
        out[node_id] = {
            **row,
            "verified_pages": round(units, 2),
            "percent": min(100, round(100 * units / target)) if target else None,
            "sessions": sessions,
        }
        return distinct

    for root in children.get(None, []):
        visit(root)
    return [out[row["id"]] for row in rows if row["id"] in out]


def coverage_nodes(conn: sqlite3.Connection, *, active_generation: str | None = None) -> list[dict]:
    if active_generation is None:
        query = "select id,parent_id,title,kind,target_pages from syllabus_node order by rowid"
        args = ()
    else:
        # Only callers holding a checked active-roster snapshot may request this.
        query = (
            "select n.id,n.parent_id,n.title,n.kind,n.target_pages from syllabus_node n "
            "join ontology_loaded_node a on n.id=a.node_id where a.generation=? order by n.rowid"
        )
        args = (active_generation,)
    rows = [dict(r) for r in conn.execute(query, args)]
    pages, counts = _pages_by_node(conn)
    return _roll_nodes(rows, pages, counts)


def _roll_nodes(rows: list[dict], pages: dict[str, Pages], counts: dict[str, int]) -> list[dict]:
    children: dict[str | None, list[dict]] = defaultdict(list)
    for r in rows:
        children[r["parent_id"]].append(r)

    out: dict[str, dict] = {}

    def roll(node: dict) -> tuple[float, float, float, int, Pages]:
        """(verified pages, capped numerator, denominator, sessions, pages no target below has claimed).

        A target covers its node's whole scope: pages verified in descendants without a target of their
        own count towards the nearest target above them, each page once.
        """
        own = pages.get(node["id"], {})
        v, num, den, n = sum(own.values()) / 100, 0.0, 0.0, counts.get(node["id"], 0)
        unclaimed: Pages = dict(own)
        for child in children.get(node["id"], []):
            cv, cnum, cden, cn, left = roll(child)
            v, num, den, n = v + cv, num + cnum, den + cden, n + cn
            for page, retention in left.items():
                unclaimed[page] = max(unclaimed.get(page, 0), retention)
        target = node["target_pages"] or 0
        if target:
            num, den = num + min(sum(unclaimed.values()) / 100, target), den + target
            unclaimed = {}
        out[node["id"]] = {
            "id": node["id"],
            "parent_id": node["parent_id"],
            "title": node["title"],
            "kind": node["kind"],
            "verified_pages": round(v, 2),
            "target_pages": int(den) if den else None,
            "percent": min(100, round(100 * num / den)) if den else None,
            "sessions": n,
        }
        return v, num, den, n, unclaimed

    for root in children.get(None, []):
        roll(root)
    return [out[r["id"]] for r in rows if r["id"] in out]


def distinct_scope_coverage(conn: sqlite3.Connection, node_id: str) -> dict | None:
    """Deduplicate evidence across one node and its descendants for a linked headline.

    The general coverage tree allocates pages separately per tagged node. This
    projection intentionally does not use that allocation for a scope percentage.
    """
    scope = """WITH RECURSIVE scope(id) AS (
        SELECT id FROM syllabus_node WHERE id=?
        UNION SELECT n.id FROM syllabus_node n JOIN scope p ON n.parent_id=p.id
    )"""
    target = conn.execute(
        scope + " SELECT count(*) AS nodes,sum(n.target_pages) AS pages "
        "FROM syllabus_node n JOIN scope ON n.id=scope.id",
        (node_id,),
    ).fetchone()
    if not target["nodes"]:
        return None
    sessions = conn.execute(
        scope + " SELECT s.id,s.document_id,cs.page AS first_page,ce.page AS last_page,r.retention_pct "
        "FROM study_session s JOIN gate_result r ON r.session_id=s.id "
        "JOIN chunk cs ON cs.id=s.start_chunk_id JOIN chunk ce ON ce.id=s.end_chunk_id "
        f"WHERE {checked_pass('r')} AND s.status='done' AND EXISTS ("
        "SELECT 1 FROM link l JOIN scope ON scope.id=l.dst_id WHERE l.src_type='session' "
        "AND l.dst_type='node' AND l.kind='tag' AND l.src_id=cast(s.id AS text))",
        (node_id,),
    ).fetchall()
    pages: dict[tuple[int, int], int] = {}
    for session in sessions:
        for page in range(session["first_page"], session["last_page"] + 1):
            key = (session["document_id"], page)
            pages[key] = max(pages.get(key, 0), session["retention_pct"])
    verified = sum(pages.values()) / 100
    target_pages = target["pages"] or None
    percent = (
        min(100, round(100 * verified / target_pages)) if target_pages and target["nodes"] == 1 else None
    )
    return {
        "verified_pages": round(verified, 2),
        "target_pages": target_pages,
        "percent": percent,
        "sessions": len(sessions),
    }


def _local_date(iso: str) -> date:
    return datetime.fromisoformat(iso).astimezone().date()


def dashboard_today(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    at = (now or datetime.now(UTC)).astimezone(UTC)
    today = at.astimezone().date()
    minutes_by_day: dict[date, float] = defaultdict(float)
    for r in conn.execute(
        "select r.finished_at, s.focused_seconds from gate_result r "
        "join study_session s on s.id = r.session_id "
        f"where {checked_pass('r')}"
    ):
        minutes_by_day[_local_date(r["finished_at"])] += r["focused_seconds"] / 60

    heatmap = [
        {
            "date": (d := today - timedelta(days=HEATMAP_DAYS - 1 - i)).isoformat(),
            "minutes": round(minutes_by_day.get(d, 0)),
        }
        for i in range(HEATMAP_DAYS)
    ]
    week = sum(minutes_by_day.get(today - timedelta(days=i), 0) for i in range(WEEK_DAYS))

    last = conn.execute(
        "select d.id, d.title, d.last_page from study_session s join document d on d.id = s.document_id "
        "order by s.id desc limit 1"
    ).fetchone()
    waiting = conn.execute(
        "select id from study_session where status = 'gate' order by id desc limit 1"
    ).fetchone()
    rv = review_stats(conn, at)
    return {
        "verified_minutes_today": round(minutes_by_day.get(today, 0)),
        "verified_minutes_week": round(week),
        "heatmap": heatmap,
        "next_block": {"document_id": last["id"], "title": last["title"], "page": last["last_page"]}
        if last
        else None,
        "awaiting_gate_session_id": waiting["id"] if waiting else None,
        "due_cards": rv["due_now"],
        "review_remaining_today": rv["remaining_today"],
        "review_eligible_today": eligible_queue_count(conn, at),
    }
