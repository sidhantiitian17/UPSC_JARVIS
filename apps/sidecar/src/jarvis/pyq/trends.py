"""Local Prelims GS-I tag trends and Direction Drift Alert (specs/pyq-trends.feature)."""

from __future__ import annotations

import sqlite3
from collections import Counter, defaultdict
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from fractions import Fraction

from jarvis.gate.evidence import checked_pass
from jarvis.pyq.service import PyqError
from jarvis.syllabus.active_ontology import ActiveNode, CheckedRoster, active_node

MIN_TAGGED = 30
MIN_VERIFIED_MINUTES = 120
WINDOW_DAYS = 28
UNDER_SERVED_MIN_WEIGHT = 15
HEAVY_MIN_TIME = 40
HEAVY_MAX_WEIGHT = 10


def subject_of_node(conn: sqlite3.Connection, node_id: str) -> tuple[str, str] | None:
    """(subject id, title): the nearest 'subject' ancestor, or the node itself when there is none."""
    seen: set[str] = set()
    cur: str | None = node_id
    first: sqlite3.Row | None = None
    while cur and cur not in seen:
        seen.add(cur)
        n = conn.execute(
            "select id, parent_id, kind, title from syllabus_node where id = ?", (cur,)
        ).fetchone()
        if n is None:
            return None
        first = first or n
        if n["kind"] == "subject":
            return n["id"], n["title"]
        cur = n["parent_id"]
    return (first["id"], first["title"]) if first else None


def topic_of_node(conn: sqlite3.Connection, node_id: str) -> dict | None:
    """The nearest 'topic' at or above the node; a tag above topic level stays at its subject."""
    seen: set[str] = set()
    cur: str | None = node_id
    topic: sqlite3.Row | None = None
    first: sqlite3.Row | None = None
    subject: sqlite3.Row | None = None
    while cur and cur not in seen and subject is None:
        seen.add(cur)
        n = conn.execute(
            "select id, parent_id, kind, title from syllabus_node where id = ?", (cur,)
        ).fetchone()
        if n is None:
            return None
        first = first or n
        if n["kind"] == "topic":
            topic = topic or n
        elif n["kind"] == "subject":
            subject = n
        cur = n["parent_id"]
    row = topic or subject or first
    if row is None:
        return None
    return {
        "id": row["id"],
        "title": row["title"],
        "level": "topic" if topic is not None else "subject",
        "subject_title": subject["title"] if topic is not None and subject is not None else None,
    }


def _tally(conn: sqlite3.Connection, group: Callable[[str], dict | None]) -> dict:
    """Accepted tags on readable Prelims GS-I questions, counted per group and year."""
    eligible: set[str] = set()
    per_q: dict[str, tuple[int, list[str]]] = {}
    for r in conn.execute(
        "select p.id, p.year, p.stem, t.node_id from pyq p "
        "left join pyq_tag t on t.pyq_id = p.id and t.status = 'accepted' "
        "where p.phase = 'prelims' and p.paper = 'gs-paper-1' and p.status != 'failed' "
        "order by p.id, t.rowid"
    ):
        if not r["stem"].strip():
            continue
        eligible.add(r["id"])
        if r["node_id"] is not None:
            per_q.setdefault(r["id"], (r["year"], []))[1].append(r["node_id"])

    rows: dict[str, dict] = {}
    years: set[int] = set()
    for year, nodes in per_q.values():
        weight = 1 / len(nodes)
        years.add(year)
        for node_id in nodes:
            info = group(node_id)
            if info is None:
                continue
            row = rows.setdefault(info["id"], {**info, "counts_by_year": {}, "total": 0.0})
            row["counts_by_year"][str(year)] = row["counts_by_year"].get(str(year), 0.0) + weight
            row["total"] += weight
    grand = sum(row["total"] for row in rows.values())
    out = [
        {
            **row,
            "counts_by_year": {y: round(v, 2) for y, v in sorted(row["counts_by_year"].items())},
            "total": round(row["total"], 2),
            "share_pct": round(100 * row["total"] / grand) if grand else 0,
        }
        for row in sorted(rows.values(), key=lambda row: (-row["total"], row["id"]))
    ]
    with_text = len(eligible)
    return {
        "years": sorted(years),
        "rows": out,
        "tagged_questions": len(per_q),
        "questions_with_text": with_text,
        "tagged_pct": round(100 * len(per_q) / with_text) if with_text else None,
    }


def trends(conn: sqlite3.Connection) -> dict:
    def group(node_id: str) -> dict | None:
        sub = subject_of_node(conn, node_id)
        return None if sub is None else {"id": sub[0], "title": sub[1]}

    result = _tally(conn, group)
    result["subjects"] = result.pop("rows")
    return result


def topic_trends(conn: sqlite3.Connection) -> dict:
    """Topic by year counts; subject level when no accepted tag reaches a topic."""
    result = _tally(conn, lambda node_id: topic_of_node(conn, node_id))
    result["level"] = "topic" if any(row["level"] == "topic" for row in result["rows"]) else "subject"
    return result


def _subject(active: ActiveNode | None) -> tuple[str, str] | None:
    if active is not None:
        for node in reversed(active.path):
            if node["kind"] == "subject":
                return node["node_id"], node["title"]
    return None


def _sample(conn: sqlite3.Connection, roster: CheckedRoster | None) -> tuple[dict, dict]:
    # Import lazily because practice uses the legacy subject helper above.
    from jarvis.pyq import candidate_themes

    rows = conn.execute(
        "select id,year,number from pyq where phase='prelims' and paper='gs-paper-1' "
        "order by year,number,id limit ?",
        (candidate_themes.MAX_ROWS + 1,),
    ).fetchall()
    if len(rows) > candidate_themes.MAX_ROWS:
        raise PyqError("The local sample exceeds the bounded direction report.")
    locators = Counter((r["year"], r["number"]) for r in rows)
    counts = {
        "local_rows": len(rows),
        "readable_rows": 0,
        "duplicate_locator_rows": 0,
        "eligible_questions": 0,
        "tagged_questions": 0,
        "tagged_years": 0,
        "missing_tags": 0,
    }
    years = set()
    by_subject: dict[tuple[str, str], Fraction] = defaultdict(Fraction)
    cache: dict = {}
    for row in rows:
        duplicate = locators[(row["year"], row["number"])] > 1
        counts["duplicate_locator_rows"] += duplicate
        q = candidate_themes._question(conn, row["id"])
        if q is None:
            continue
        counts["readable_rows"] += 1
        if duplicate or not candidate_themes._owner_keyed(q):
            continue
        counts["eligible_questions"] += 1
        bindings = candidate_themes._bindings(conn, q, roster, cache)
        accepted = {tag["node_id"] for tag in q["tags"] if tag["status"] == "accepted"}
        subjects = {_subject(active) for active in bindings.values()}
        # Partial stale/missing tags cannot allocate all weight to the survivors.
        if not subjects or None in subjects or set(bindings) != accepted:
            continue
        counts["tagged_questions"] += 1
        years.add(q["year"])
        for subject in subjects:
            by_subject[subject] += Fraction(1, len(subjects))
    counts["tagged_years"] = len(years)
    counts["missing_tags"] = counts["eligible_questions"] - counts["tagged_questions"]
    return counts, dict(by_subject)


def _time_by_subject(
    conn: sqlite3.Connection, now: datetime, roster: CheckedRoster | None
) -> tuple[dict, dict]:
    at = now.astimezone(UTC)
    since = at - timedelta(days=WINDOW_DAYS)
    tags: dict[str, set[str]] = defaultdict(set)
    for r in conn.execute(
        "select src_id,dst_id from link where src_type='session' and dst_type='node' and kind='tag'"
    ):
        tags[r["src_id"]].add(r["dst_id"])
    seconds: dict[tuple[str, str], Fraction] = defaultdict(Fraction)
    cache: dict[str, tuple[str, str] | None] = {}
    counts = {
        "checked_sessions": 0,
        "mapped_sessions": 0,
        "checked_seconds": 0,
        "mapped_seconds": 0,
        "invalid_checked_sessions": 0,
    }
    for r in conn.execute(
        "select s.id,s.focused_seconds,g.finished_at from gate_result g "
        "join study_session s on s.id=g.session_id "
        f"where {checked_pass('g')} and s.status='done'"
    ):
        try:
            finished = datetime.fromisoformat(r["finished_at"])
            if finished.utcoffset() is None:
                raise ValueError
            finished = finished.astimezone(UTC)
        except (ValueError, TypeError, OverflowError):
            counts["invalid_checked_sessions"] += 1
            continue
        if not since <= finished <= at:
            continue
        duration = r["focused_seconds"]
        if type(duration) is not int or not 0 < duration <= 86400:
            counts["invalid_checked_sessions"] += 1
            continue
        counts["checked_sessions"] += 1
        counts["checked_seconds"] += duration
        subjects = set()
        for node in tags[str(r["id"])]:
            if node not in cache:
                cache[node] = _subject(active_node(conn, node, roster=roster))
            subjects.add(cache[node])
        # Stored session tags may have been generated automatically or changed manually.
        # Unknown/mixed mappings stay wholly unmapped, never redistributed.
        if subjects and None not in subjects:
            counts["mapped_sessions"] += 1
            counts["mapped_seconds"] += duration
            for subject in subjects:
                seconds[subject] += Fraction(duration, len(subjects))
    counts["unmapped_sessions"] = counts["checked_sessions"] - counts["mapped_sessions"]
    for key in ("checked", "mapped"):
        counts[f"{key}_minutes"] = round(counts[f"{key}_seconds"] / 60, 2)
    counts["unmapped_minutes"] = round((counts["checked_seconds"] - counts["mapped_seconds"]) / 60, 2)
    return counts, dict(seconds)


def drift(conn: sqlite3.Connection, now: datetime | None = None, *, roster: CheckedRoster | None) -> dict:
    sample, weight = _sample(conn, roster)
    recent, time = _time_by_subject(conn, now or datetime.now(UTC), roster)
    evidence = {**sample, **recent, "roster_available": roster is not None}
    evidence.pop("checked_seconds")
    evidence.pop("mapped_seconds")
    tagged = sample["tagged_questions"]
    mapped_seconds = recent["mapped_seconds"]
    enough = (
        roster is not None
        and tagged >= MIN_TAGGED
        and sample["tagged_years"] >= 3
        and tagged * 5 >= 4 * sample["eligible_questions"]
        and mapped_seconds >= MIN_VERIFIED_MINUTES * 60
        and mapped_seconds * 5 >= 4 * recent["checked_seconds"]
        and recent["invalid_checked_sessions"] == 0
    )
    rows = []
    alerts = []
    for subject in sorted(weight.keys() | time.keys(), key=lambda sub: (-weight.get(sub, 0), sub)):
        sid, title = subject
        w = 100 * weight.get(subject, 0) / tagged if tagged else 0
        ts = 100 * time.get(subject, 0) / mapped_seconds if mapped_seconds else 0
        row = {
            "subject_id": sid,
            "title": title,
            "weight_share_pct": round(w),
            "time_share_pct": round(ts),
            "verified_minutes": round(time.get(subject, 0) / 60),
        }
        rows.append(row)
        if not enough:
            continue
        if w >= UNDER_SERVED_MIN_WEIGHT and ts < w / 2:
            kind = "under_served"
            text = (
                f"{title}: {round(w)}% of the tagged local sample and {round(ts)}% of mapped "
                "checked session time. Consider reviewing your next focus block; "
                "this is not a target allocation."
            )
        elif ts >= HEAVY_MIN_TIME and w < HEAVY_MAX_WEIGHT:
            kind = "heavily_studied"
            text = (
                f"{title}: {round(ts)}% of mapped checked session time and {round(w)}% of the "
                "tagged local sample. If your focus is GS-I, consider whether this matches your goals."
            )
        else:
            continue
        alerts.append(
            {
                "subject_id": sid,
                "kind": kind,
                "weight_share_pct": row["weight_share_pct"],
                "time_share_pct": row["time_share_pct"],
                "text": text,
            }
        )
    return {
        "enough_data": enough,
        "message": (
            "Historical local GS-I sample compared with mapped checked session time over 28 days."
            if enough
            else "Not enough data yet: at least 30 tagged questions across three years, "
            "80% of eligible questions tagged, 120 mapped checked minutes and 80% mapped time, "
            "with current roster and valid receipts, are required."
        ),
        "alerts": alerts,
        "rows": rows,
        "evidence": evidence,
    }
