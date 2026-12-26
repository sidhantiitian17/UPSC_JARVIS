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
LEVELS = ("subject", "topic", "microtheme")
MAX_LEVEL_ROWS = 12
MAX_MAINS_MARKS = 300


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


# A level node is (node_id, title, subject_title); subject_title is None at subject level.
LevelNode = tuple[str, str, str | None]


def _at_level(active: ActiveNode | None, level: str) -> LevelNode | None:
    """Nearest ancestor-or-self of the level's kind, with its subject context."""
    if active is None:
        return None
    subject = _subject(active)
    for node in reversed(active.path):
        if node["kind"] == level:
            return (
                node["node_id"],
                node["title"],
                None if level == "subject" else (subject[1] if subject else None),
            )
    return None


def _sample(conn: sqlite3.Connection, roster: CheckedRoster | None) -> tuple[dict, dict]:
    """Eligible Prelims GS-I sample with per-level weights.

    Subject and micro-theme levels keep the verified rule: every accepted tag must be a
    reciprocal reviewed micro-theme in the intact roster. Topic level additionally counts
    questions tagged at topic level (or below), so its denominator can differ.
    """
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
    levels = {
        level: {"tagged_questions": 0, "years": set(), "weights": defaultdict(Fraction)} for level in LEVELS
    }
    cache: dict = {}
    topic_cache: dict[str, LevelNode | None] = {}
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
        if subjects and None not in subjects and set(bindings) == accepted:
            counts["tagged_questions"] += 1
            for level, nodes in (
                ("subject", {(sid, title, None) for sid, title in subjects}),
                ("microtheme", {_at_level(active, "microtheme") for active in bindings.values()}),
            ):
                entry = levels[level]
                entry["tagged_questions"] += 1
                entry["years"].add(q["year"])
                for node in nodes:
                    entry["weights"][node] += Fraction(1, len(nodes))
        # Topic level: every accepted tag reciprocal-linked and resolving to a topic.
        if accepted and roster is not None:
            links = {
                r[0]
                for r in conn.execute(
                    "select dst_id from link where src_type='pyq' and src_id=? "
                    "and dst_type='node' and kind='tag'",
                    (q["id"],),
                )
            }
            topics = set()
            for node_id in accepted:
                if node_id not in topic_cache:
                    topic_cache[node_id] = _at_level(active_node(conn, node_id, roster=roster), "topic")
                topics.add(topic_cache[node_id] if node_id in links else None)
            if topics and None not in topics:
                entry = levels["topic"]
                entry["tagged_questions"] += 1
                entry["years"].add(q["year"])
                for node in topics:
                    entry["weights"][node] += Fraction(1, len(topics))
    counts["tagged_years"] = len(levels["subject"]["years"])
    counts["missing_tags"] = counts["eligible_questions"] - counts["tagged_questions"]
    return counts, levels


def _time_by_level(
    conn: sqlite3.Connection, now: datetime, roster: CheckedRoster | None
) -> tuple[dict, dict]:
    """Checked session time mapped independently at each level.

    A session tagged only above a level (e.g. at subject) is unmapped at finer levels,
    so each level abstains on its own mapped-time evidence.
    """
    at = now.astimezone(UTC)
    since = at - timedelta(days=WINDOW_DAYS)
    tags: dict[str, set[str]] = defaultdict(set)
    for r in conn.execute(
        "select src_id,dst_id from link where src_type='session' and dst_type='node' and kind='tag'"
    ):
        tags[r["src_id"]].add(r["dst_id"])
    shared = {"checked_sessions": 0, "checked_seconds": 0, "invalid_checked_sessions": 0}
    levels = {
        level: {"mapped_sessions": 0, "mapped_seconds": 0, "seconds": defaultdict(Fraction)}
        for level in LEVELS
    }
    cache: dict[str, dict[str, LevelNode | None]] = {}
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
            shared["invalid_checked_sessions"] += 1
            continue
        if not since <= finished <= at:
            continue
        duration = r["focused_seconds"]
        if type(duration) is not int or not 0 < duration <= 86400:
            shared["invalid_checked_sessions"] += 1
            continue
        shared["checked_sessions"] += 1
        shared["checked_seconds"] += duration
        resolved: dict[str, set] = {level: set() for level in LEVELS}
        for node in tags[str(r["id"])]:
            if node not in cache:
                active = active_node(conn, node, roster=roster)
                cache[node] = {level: _at_level(active, level) for level in LEVELS}
            for level in LEVELS:
                resolved[level].add(cache[node][level])
        # Stored session tags may have been generated automatically or changed manually.
        # Unknown/mixed mappings stay wholly unmapped at that level, never redistributed.
        for level in LEVELS:
            nodes = resolved[level]
            if nodes and None not in nodes:
                entry = levels[level]
                entry["mapped_sessions"] += 1
                entry["mapped_seconds"] += duration
                for node in nodes:
                    entry["seconds"][node] += Fraction(duration, len(nodes))
    return shared, levels


def _enough(
    roster_available: bool, tagged: int, years: int, eligible: int, mapped: int, checked: int, invalid: int
) -> bool:
    return (
        roster_available
        and tagged >= MIN_TAGGED
        and years >= 3
        and tagged * 5 >= 4 * eligible
        and mapped >= MIN_VERIFIED_MINUTES * 60
        and mapped * 5 >= 4 * checked
        and invalid == 0
    )


def _alerts(rows: list[dict], enough: bool, sample_label: str, focus: str = "GS-I") -> list[dict]:
    alerts = []
    if not enough:
        return alerts
    for row in rows:
        w, ts, title = row["_weight"], row["_time"], row["title"]
        if w >= UNDER_SERVED_MIN_WEIGHT and ts < w / 2:
            kind = "under_served"
            text = (
                f"{title}: {round(w)}% of {sample_label} and {round(ts)}% of mapped "
                "checked session time. Consider reviewing your next focus block; "
                "this is not a target allocation."
            )
        elif ts >= HEAVY_MIN_TIME and w < HEAVY_MAX_WEIGHT:
            kind = "heavily_studied"
            text = (
                f"{title}: {round(ts)}% of mapped checked session time and {round(w)}% of "
                f"{sample_label}. If your focus is {focus}, consider whether this matches your goals."
            )
        else:
            continue
        alerts.append(
            {
                "node_id": row["node_id"],
                "title": title,
                "kind": kind,
                "weight_share_pct": row["weight_share_pct"],
                "time_share_pct": row["time_share_pct"],
                "text": text,
            }
        )
    return alerts


def _level_report(
    level: str, sample: dict, time: dict, shared: dict, eligible: int, roster_available: bool
) -> dict:
    tagged = sample["tagged_questions"]
    mapped = time["mapped_seconds"]
    enough = _enough(
        roster_available,
        tagged,
        len(sample["years"]),
        eligible,
        mapped,
        shared["checked_seconds"],
        shared["invalid_checked_sessions"],
    )
    rows = []
    for node in sorted(
        sample["weights"].keys() | time["seconds"].keys(), key=lambda n: (-sample["weights"].get(n, 0), n)
    ):
        w = 100 * sample["weights"].get(node, 0) / tagged if tagged else Fraction(0)
        ts = 100 * time["seconds"].get(node, 0) / mapped if mapped else Fraction(0)
        rows.append(
            {
                "node_id": node[0],
                "title": node[1],
                "subject_title": node[2],
                "weight_share_pct": round(w),
                "time_share_pct": round(ts),
                "verified_minutes": round(time["seconds"].get(node, 0) / 60),
                "_weight": w,
                "_time": ts,
            }
        )
    label = "the tagged local sample" if level == "subject" else f"the tagged local {level} sample"
    alerts = _alerts(rows, enough, label)
    for row in rows:
        del row["_weight"], row["_time"]
    noun = {"subject": "subject", "topic": "topic", "microtheme": "micro-theme"}[level]
    return {
        "level": level,
        "enough_data": enough,
        "message": (
            f"Historical local GS-I sample at {noun} level compared with mapped checked "
            "session time over 28 days."
            if enough
            else f"Not enough data yet at {noun} level: at least 30 tagged questions across "
            "three years, 80% of eligible questions tagged, 120 mapped checked minutes and "
            "80% mapped time, with current roster and valid receipts, are required."
        ),
        "alerts": alerts,
        "rows": rows if level == "subject" else rows[:MAX_LEVEL_ROWS],
        "omitted_rows": 0 if level == "subject" else max(0, len(rows) - MAX_LEVEL_ROWS),
        "evidence": {
            "tagged_questions": tagged,
            "eligible_questions": eligible,
            "tagged_years": len(sample["years"]),
            "checked_sessions": shared["checked_sessions"],
            "mapped_sessions": time["mapped_sessions"],
            "unmapped_sessions": shared["checked_sessions"] - time["mapped_sessions"],
            "checked_minutes": round(shared["checked_seconds"] / 60, 2),
            "mapped_minutes": round(mapped / 60, 2),
            "unmapped_minutes": round((shared["checked_seconds"] - mapped) / 60, 2),
        },
    }


def _mains(conn: sqlite3.Connection, roster: CheckedRoster | None, time: dict, shared: dict) -> dict:
    """Marks-weighted Mains section: subject shares of tagged marks vs mapped checked time."""
    from jarvis.pyq import candidate_themes

    rows = conn.execute(
        "select id,year,paper,number,marks,stem,status from pyq where phase='mains' "
        "order by year,paper,number,id limit ?",
        (candidate_themes.MAX_ROWS + 1,),
    ).fetchall()
    if len(rows) > candidate_themes.MAX_ROWS:
        raise PyqError("The local sample exceeds the bounded direction report.")
    locators = Counter((r["year"], r["paper"], r["number"]) for r in rows)
    evidence = {
        "local_rows": len(rows),
        "readable_rows": 0,
        "duplicate_locator_rows": 0,
        "eligible_questions": 0,
        "tagged_questions": 0,
        "missing_tags": 0,
        "tagged_years": 0,
        "questions_without_marks": 0,
        "total_marks": 0.0,
    }
    years: set[int] = set()
    weights: dict[LevelNode, Fraction] = defaultdict(Fraction)
    total_marks = Fraction(0)
    cache: dict[str, LevelNode | None] = {}
    for row in rows:
        duplicate = locators[(row["year"], row["paper"], row["number"])] > 1
        evidence["duplicate_locator_rows"] += duplicate
        if row["status"] == "failed" or not (row["stem"] or "").strip():
            continue
        evidence["readable_rows"] += 1
        if duplicate:
            continue
        evidence["eligible_questions"] += 1
        marks = row["marks"]
        usable = type(marks) in (int, float) and marks == marks and 0 < marks <= MAX_MAINS_MARKS
        if not usable:
            evidence["questions_without_marks"] += 1
            continue
        accepted = {
            r[0]
            for r in conn.execute(
                "select node_id from pyq_tag where pyq_id=? and status='accepted'", (row["id"],)
            )
        }
        links = {
            r[0]
            for r in conn.execute(
                "select dst_id from link where src_type='pyq' and src_id=? "
                "and dst_type='node' and kind='tag'",
                (row["id"],),
            )
        }
        subjects = set()
        for node_id in accepted:
            if node_id not in cache:
                cache[node_id] = _at_level(active_node(conn, node_id, roster=roster), "subject")
            subjects.add(cache[node_id] if node_id in links else None)
        # Partial stale/missing tags cannot allocate all marks to the survivors.
        if not subjects or None in subjects:
            continue
        evidence["tagged_questions"] += 1
        years.add(row["year"])
        share = Fraction(str(marks)) / len(subjects)
        total_marks += Fraction(str(marks))
        for node in subjects:
            weights[node] += share
    evidence["tagged_years"] = len(years)
    evidence["missing_tags"] = evidence["eligible_questions"] - evidence["tagged_questions"]
    evidence["total_marks"] = round(float(total_marks), 2)
    mapped = time["mapped_seconds"]
    evidence.update(
        checked_sessions=shared["checked_sessions"],
        mapped_sessions=time["mapped_sessions"],
        unmapped_sessions=shared["checked_sessions"] - time["mapped_sessions"],
        checked_minutes=round(shared["checked_seconds"] / 60, 2),
        mapped_minutes=round(mapped / 60, 2),
        unmapped_minutes=round((shared["checked_seconds"] - mapped) / 60, 2),
    )
    enough = _enough(
        roster is not None,
        evidence["tagged_questions"],
        len(years),
        evidence["eligible_questions"],
        mapped,
        shared["checked_seconds"],
        shared["invalid_checked_sessions"],
    )
    out_rows = []
    for node in sorted(weights.keys() | time["seconds"].keys(), key=lambda n: (-weights.get(n, 0), n)):
        w = 100 * weights.get(node, 0) / total_marks if total_marks else Fraction(0)
        ts = 100 * time["seconds"].get(node, 0) / mapped if mapped else Fraction(0)
        out_rows.append(
            {
                "node_id": node[0],
                "title": node[1],
                "marks": round(float(weights.get(node, 0)), 2),
                "marks_share_pct": round(w),
                "weight_share_pct": round(w),
                "time_share_pct": round(ts),
                "verified_minutes": round(time["seconds"].get(node, 0) / 60),
                "_weight": w,
                "_time": ts,
            }
        )
    alerts = _alerts(out_rows, enough, "tagged local Mains marks", focus="Mains")
    for row in out_rows:
        del row["_weight"], row["_time"], row["weight_share_pct"]
    return {
        "enough_data": enough,
        "message": (
            "Historical local Mains sample, weighted by tagged marks, compared with mapped "
            "checked session time over 28 days."
            if enough
            else "Not enough data yet for the Mains section: at least 30 tagged Mains questions "
            "with usable marks across three years, 80% of eligible questions tagged, 120 mapped "
            "checked minutes and 80% mapped time, with current roster and valid receipts, "
            "are required."
        ),
        "alerts": alerts,
        "rows": out_rows,
        "evidence": evidence,
    }


def drift(conn: sqlite3.Connection, now: datetime | None = None, *, roster: CheckedRoster | None) -> dict:
    sample, samples = _sample(conn, roster)
    shared, times = _time_by_level(conn, now or datetime.now(UTC), roster)
    eligible = sample["eligible_questions"]
    levels = [
        _level_report(level, samples[level], times[level], shared, eligible, roster is not None)
        for level in LEVELS
    ]
    subject = levels[0]
    subject_time = times["subject"]
    evidence = {
        **sample,
        "checked_sessions": shared["checked_sessions"],
        "mapped_sessions": subject_time["mapped_sessions"],
        "unmapped_sessions": shared["checked_sessions"] - subject_time["mapped_sessions"],
        "invalid_checked_sessions": shared["invalid_checked_sessions"],
        "checked_minutes": round(shared["checked_seconds"] / 60, 2),
        "mapped_minutes": round(subject_time["mapped_seconds"] / 60, 2),
        "unmapped_minutes": round((shared["checked_seconds"] - subject_time["mapped_seconds"]) / 60, 2),
        "roster_available": roster is not None,
    }
    return {
        "enough_data": subject["enough_data"],
        "message": (
            "Historical local GS-I sample compared with mapped checked session time over 28 days."
            if subject["enough_data"]
            else "Not enough data yet: at least 30 tagged questions across three years, "
            "80% of eligible questions tagged, 120 mapped checked minutes and 80% mapped time, "
            "with current roster and valid receipts, are required."
        ),
        "alerts": [
            {
                "subject_id": a["node_id"],
                "kind": a["kind"],
                "weight_share_pct": a["weight_share_pct"],
                "time_share_pct": a["time_share_pct"],
                "text": a["text"],
            }
            for a in subject["alerts"]
        ],
        "rows": [
            {
                "subject_id": r["node_id"],
                "title": r["title"],
                "weight_share_pct": r["weight_share_pct"],
                "time_share_pct": r["time_share_pct"],
                "verified_minutes": r["verified_minutes"],
            }
            for r in subject["rows"]
        ],
        "evidence": evidence,
        "levels": levels,
        "mains": _mains(conn, roster, subject_time, shared),
    }
