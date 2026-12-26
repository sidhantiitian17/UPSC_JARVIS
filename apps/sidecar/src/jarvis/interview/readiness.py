"""How far the owner has prepared: covered syllabus, revision and interview practice, and one of four levels.

Counted from records only. A topic counts when a reading of it passed its recall check, as everywhere in the
app. The shapes and the formula are the ones in docs/interview-room-protocol.md, shared with the server.
"""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.gate.evidence import checked_pass
from jarvis.review.cycles import topic_recalls

Level = Literal["foundation", "developing", "advanced", "board-ready"]
LEVELS: tuple[Level, ...] = ("foundation", "developing", "advanced", "board-ready")
WEIGHTS = {"coverage": 50, "revision": 25, "mock": 25}
FROM = (0, 35, 60, 80)  # the lowest score of each level
COVERED = (0, 25, 50, 75)  # and the least share of the syllabus it needs
READY_MOCK = 60
RECENT_DAYS = 45
MAX_SUBJECTS = 30
MAX_TOPICS = 100


class SubjectCoverage(BaseModel):
    subject: str
    coverage_pct: float
    covered_topics: list[str]
    last_revised: str | None
    revisions: int = Field(description="Days on which a due revision of this subject was done")


class SyllabusCoverage(BaseModel):
    overall_coverage_pct: float
    source: Literal["app_tracker"] = "app_tracker"
    subjects: list[SubjectCoverage] = Field(description="Only subjects with something covered")


class LevelBasis(BaseModel):
    coverage_pct: float
    revision_score_pct: float | None = Field(
        description="Share of the covered topics due for revision that were revised in the last 45 days"
    )
    mock_score_pct: float | None = Field(description="Mean of the last five interviews, trials left out")
    mocks_taken: int


class PreparationLevel(BaseModel):
    level: Level
    basis: LevelBasis


def level_of(basis: LevelBasis) -> tuple[Level, str]:
    """The level, and what holds it there."""
    parts = {
        "coverage": basis.coverage_pct,
        "revision": basis.revision_score_pct,
        "mock": basis.mock_score_pct,
    }
    known = {name: value for name, value in parts.items() if value is not None}
    score = sum(WEIGHTS[n] * v for n, v in known.items()) / sum(WEIGHTS[n] for n in known)
    by_score = max(i for i, least in enumerate(FROM) if score >= least)
    by_coverage = max(i for i, least in enumerate(COVERED) if basis.coverage_pct >= least)
    at = min(by_score, by_coverage)
    if at == 3 and (basis.mock_score_pct or 0) < READY_MOCK:
        return "advanced", f"Board-ready also needs {READY_MOCK} of 100 in interview practice."
    if at == 3:
        return "board-ready", "Coverage, revision and interview practice all hold."
    if by_coverage < by_score:
        return LEVELS[at], f"The next level needs {COVERED[at + 1]}% of the syllabus covered."
    return LEVELS[at], (
        f"Your score is {score:.0f}. The next level needs {FROM[at + 1]}, and at least "
        f"{COVERED[at + 1]}% of the syllabus covered."
    )


class _Unit(BaseModel):
    """The smallest thing counted: a microtheme, or a topic that has none."""

    id: str
    title: str
    topic: str | None
    subject: str


def _units(conn: sqlite3.Connection) -> tuple[list[_Unit], dict[str, str], dict[str, str]]:
    """Units in syllabus order, the unit of every node inside one, and the title of every subject."""
    rows = [dict(r) for r in conn.execute("select id,parent_id,title,kind,paper from syllabus_node")]
    nodes = {r["id"]: r for r in rows}

    def above(node_id: str) -> list[dict]:
        found: list[dict] = []
        at: str | None = node_id
        while at in nodes and nodes[at] not in found:
            found.append(nodes[at])
            at = nodes[at]["parent_id"]
        return found

    split = {
        up["id"] for r in rows if r["kind"] == "microtheme" for up in above(r["id"]) if up["kind"] == "topic"
    }
    units: list[_Unit] = []
    unit_of: dict[str, str] = {}
    subjects: dict[str, str] = {}
    for row in rows:
        path = above(row["id"])
        subject = next((n for n in path if n["kind"] == "subject"), None)
        if subject is None:
            continue
        subjects[subject["id"]] = subject["title"]
        topic = next((n for n in path if n["kind"] == "topic"), None)
        own = next((n for n in path if n["kind"] == "microtheme"), None)
        if own is None and topic is not None and topic["id"] not in split:
            own = topic
        if own is None:
            continue
        unit_of[row["id"]] = own["id"]
        if own["id"] == row["id"]:
            units.append(
                _Unit(
                    id=row["id"],
                    title=row["title"],
                    topic=topic["id"] if topic else None,
                    subject=subject["id"],
                )
            )
    # One name for each subject: Prelims and Mains share some.
    papers = {r["id"]: r["paper"] for r in rows}
    names = list(subjects.values())
    for node_id, title in subjects.items():
        if names.count(title) > 1:
            subjects[node_id] = f"{title} ({papers[node_id] or node_id})"
    return units, unit_of, subjects


def _tagged(conn: sqlite3.Connection) -> set[str]:
    return {
        r["dst_id"]
        for r in conn.execute(
            "select distinct l.dst_id from link l join study_session s on l.src_id=cast(s.id as text) "
            "join gate_result g on g.session_id=s.id where l.src_type='session' and l.dst_type='node' "
            f"and l.kind='tag' and s.status='done' and {checked_pass('g')}"
        )
    }


def _titles(units: list[_Unit], covered: set[str], topics: dict[str, str]) -> list[str]:
    """A topic by its own name when all of it is covered, otherwise each covered part."""
    of_topic: dict[str, list[_Unit]] = defaultdict(list)
    for unit in units:
        of_topic[unit.topic or unit.id].append(unit)
    whole, parts = [], []
    for topic, inside in of_topic.items():
        have = [u for u in inside if u.id in covered]
        if len(have) == len(inside):
            whole.append(topics.get(topic, inside[0].title))
        else:
            name = topics.get(topic)
            parts += [f"{name}: {u.title}" if name else u.title for u in have]
    return [title[:200] for title in dict.fromkeys(whole + parts)][:MAX_TOPICS]


def coverage(conn: sqlite3.Connection, now: datetime) -> tuple[SyllabusCoverage, float | None]:
    """What is covered, and the share of it revised lately. Null while no revision was due yet."""
    units, unit_of, subjects = _units(conn)
    tagged = _tagged(conn)
    covered = {unit_of[node] for node in tagged if node in unit_of}
    covered |= {u.id for u in units if u.topic in tagged}  # the whole topic was read as one
    topics = {
        r["id"]: r["title"] for r in conn.execute("select id,title from syllabus_node where kind='topic'")
    }

    today = now.astimezone().date()
    revised: dict[str, set] = defaultdict(set)
    due = recent = 0
    for topic in topic_recalls(conn, now.astimezone(UTC)):
        done = topic["done_on"]
        if topic["subject_id"]:
            revised[topic["subject_id"]].update(done)
        if done or topic["days_overdue"]:
            due += 1
            recent += bool(done) and max(done) >= today - timedelta(days=RECENT_DAYS)

    of_subject: dict[str, list[_Unit]] = defaultdict(list)
    for unit in units:
        of_subject[unit.subject].append(unit)
    found = []
    for subject, inside in of_subject.items():
        have = sum(u.id in covered for u in inside)
        if have:
            days = revised[subject]
            found.append(
                SubjectCoverage(
                    subject=subjects[subject][:200],
                    coverage_pct=round(100 * have / len(inside), 1),
                    covered_topics=_titles(inside, covered, topics),
                    last_revised=max(days).isoformat() if days else None,
                    revisions=min(50, len(days)),
                )
            )
    found.sort(key=lambda s: -s.coverage_pct)
    overall = round(100 * len(covered) / len(units), 1) if units else 0.0
    return (
        SyllabusCoverage(overall_coverage_pct=overall, subjects=found[:MAX_SUBJECTS]),
        round(100 * recent / due, 1) if due else None,
    )
