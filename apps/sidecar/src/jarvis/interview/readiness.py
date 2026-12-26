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
MAX_SUBJECTS = 60
MAX_TOPICS = 100
MAX_TITLE = 200


class SubjectCoverage(BaseModel):
    subject: str
    coverage_pct: float
    covered_topics: list[str]
    last_revised: str | None
    revisions: int = Field(description="Days on which a due revision of this subject was done")


class SyllabusCoverage(BaseModel):
    overall_coverage_pct: float
    source: Literal["app_tracker"] = "app_tracker"
    subjects: list[SubjectCoverage] = Field(description="Only subjects with something read")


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


class Study(BaseModel):
    coverage: SyllabusCoverage
    revision_pct: float | None = Field(description="Null while no revision was due yet")
    counted: int = Field(description="Parts of the syllabus read with a passed recall check")
    headings: int = Field(description="Headings read as a whole, which count for no single part")
    loaded: bool = Field(description="The syllabus itself could be read")

    def nothing(self) -> str | None:
        """Why there is no level at all, which is not the same as a low one."""
        if self.counted:
            return None
        if not self.loaded:
            return "The syllabus could not be read, so there is no level now."
        if self.headings:
            return (
                "No level yet. Your readings are tagged to whole headings. Tag them to the smaller parts "
                "under a heading, so that they count."
            )
        return "No level yet. It begins with a reading tagged to the syllabus whose recall check you pass."


PARTS = ("topic", "microtheme", "concept", "thinker")


def _grouped(name: str, titles: list[str]) -> list[str]:
    """`name: a; b; c`, on as few lines as the length of a line allows."""
    lines: list[str] = []
    for title in titles:
        if lines and len(lines[-1]) + len(title) + 2 <= MAX_TITLE:
            lines[-1] += f"; {title}"
        else:
            lines.append(f"{name}: {title}"[:MAX_TITLE])
    return lines


def study(conn: sqlite3.Connection, now: datetime) -> Study:
    """What was read and recalled, by the smallest parts of the syllabus in use. Nothing here says mastered.

    A part is a node with nothing under it, as on the Syllabus screen. The owner need not have reviewed it:
    they tagged the reading themselves.
    """
    rows = conn.execute(
        "select n.id,n.parent_id,n.title,n.kind,n.paper from syllabus_node n "
        "join ontology_loaded_node a on a.node_id=n.id "
        "join ontology_loaded_state s on s.generation=a.generation order by n.sort_order,n.rowid"
    ).fetchall()
    nodes = {r["id"]: r for r in rows}
    parents = {r["parent_id"] for r in rows}
    recalled = {
        r["dst_id"]
        for r in conn.execute(
            "select distinct l.dst_id from link l join study_session s on l.src_id=cast(s.id as text) "
            "join gate_result g on g.session_id=s.id where l.src_type='session' and l.dst_type='node' "
            f"and l.kind='tag' and s.status='done' and {checked_pass('g')}"
        )
    }

    def nearest(node_id: str, kind: str) -> str | None:
        seen: set[str] = set()
        at: str | None = node_id
        while at in nodes and at not in seen:
            if nodes[at]["kind"] == kind:
                return at
            seen.add(at)
            at = nodes[at]["parent_id"]
        return None

    parts: dict[str, dict[str | None, list[str]]] = defaultdict(lambda: defaultdict(list))
    broad: dict[str, list[str]] = defaultdict(list)
    headings = 0
    for node_id, row in nodes.items():
        subject = nearest(node_id, "subject")
        if subject is None or row["kind"] not in PARTS:
            headings += node_id in recalled
        elif node_id not in parents:
            parts[subject][nearest(node_id, "topic")].append(node_id)
        elif node_id in recalled:
            headings += 1
            broad[subject].append(node_id)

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

    names = [nodes[subject]["title"] for subject in parts]
    found, counted, total = [], 0, 0
    for subject, topics in parts.items():
        lines: list[str] = []
        have_here = all_here = 0
        for topic, inside in topics.items():
            have = [nodes[n]["title"] for n in inside if n in recalled]
            have_here, all_here = have_here + len(have), all_here + len(inside)
            if topic is None:
                lines += [title[:MAX_TITLE] for title in have]
            elif len(have) == len(inside):
                lines.append(nodes[topic]["title"][:MAX_TITLE])
            else:
                lines += _grouped(nodes[topic]["title"], have)
        lines += [f"{nodes[n]['title'][: MAX_TITLE - 15]} (read in part)" for n in broad[subject]]
        counted, total = counted + have_here, total + all_here
        if lines:
            title, days = nodes[subject]["title"], revised[subject]
            if names.count(title) > 1:  # Prelims and Mains share some
                title = f"{title} ({nodes[subject]['paper'] or subject})"
            found.append(
                SubjectCoverage(
                    subject=title[:MAX_TITLE],
                    coverage_pct=round(100 * have_here / all_here, 1),
                    covered_topics=list(dict.fromkeys(lines))[:MAX_TOPICS],
                    last_revised=max(days).isoformat() if days else None,
                    revisions=min(50, len(days)),
                )
            )
    found.sort(key=lambda s: -s.coverage_pct)
    return Study(
        coverage=SyllabusCoverage(
            overall_coverage_pct=round(100 * counted / total, 1) if total else 0.0,
            subjects=found[:MAX_SUBJECTS],
        ),
        revision_pct=round(100 * recent / due, 1) if due else None,
        counted=counted,
        headings=headings,
        loaded=bool(rows),
    )
