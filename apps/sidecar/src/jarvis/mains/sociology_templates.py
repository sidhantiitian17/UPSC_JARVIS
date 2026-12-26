"""M7.17 remainder: titles-only Sociology thinker templates + practice-rubric snapshot.

Template titles are copied verbatim from the owner-source nodes of the bundled
syllabus ontology (config/syllabus/sociology.yaml: soc1.s4.a-f, soc2.a.i.a-c,
soc2.b.ii.a; all ``source: owner``, ``reviewed: false``). Draft-source thinker
nodes are deliberately excluded. No facts, quotes or attributions are seeded:
each template only heads the owner's own notes with neutral writing prompts.
"""

from __future__ import annotations

import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.mains.rubric import read_rubric

Paper = Literal["I", "II"]

# Neutral section prompts, shared by every template. Writing questions only.
SECTIONS = (
    "Concept: define the terms you need, in your own words.",
    "Argument: state the position you can support from your own source notes.",
    "Counterpoint: name a limitation or alternative explanation.",
    "Indian context: add an example from your own source, if relevant.",
    "Conclusion: return to the directive without a new unsupported claim.",
)

# (node_id, paper, verbatim owner-syllabus title)
_TITLES: tuple[tuple[str, Paper, str], ...] = (
    (
        "soc1.s4.a",
        "I",
        "Karl Marx - Historical materialism, mode of production, alienation, class struggle.",
    ),
    (
        "soc1.s4.b",
        "I",
        "Emile Durkheim - Division of labour, social fact, suicide, religion and society.",
    ),
    (
        "soc1.s4.c",
        "I",
        "Max Weber - Social action, ideal types, authority, bureaucracy, protestant ethic and "
        "the spirit of capitalism.",
    ),
    ("soc1.s4.d", "I", "Talcott Parsons - Social system, pattern variables."),
    (
        "soc1.s4.e",
        "I",
        "Robert K. Merton - Latent and manifest functions, conformity and deviance, reference groups.",
    ),
    ("soc1.s4.f", "I", "Mead - Self and identity."),
    ("soc2.a.i.a", "II", "Indology (G.S. Ghurye)."),
    ("soc2.a.i.b", "II", "Structural functionalism (M. N. Srinivas)."),
    ("soc2.a.i.c", "II", "Marxist sociology (A. R. Desai)."),
    (
        "soc2.b.ii.a",
        "II",
        "Perspectives on the study of caste systems: G. S. Ghurye, M. N. Srinivas, "
        "Louis Dumont, Andre Beteille.",
    ),
)

# Sociology self-check prompts keyed by the existing practice-rubric criterion
# ids. Questions for the owner only; they assert nothing about any thinker.
_SELF_CHECKS = {
    "relevance": "Does the answer follow the directive and cover each part of the question?",
    "analysis": "Is there a counterpoint or limit, not only one side?",
    "evidence": "Can every thinker attribution be supported from your own source notes?",
    "structure": "Are concept, argument, counterpoint and context in a clear order?",
    "expression": "Are sociological terms defined once and used consistently?",
    "conclusion": "Does the close answer the question without a new unsupported claim?",
}


class Closed(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class ThinkerTemplate(Closed):
    node_id: str
    paper: Paper
    title: str
    source: Literal["owner-syllabus"] = "owner-syllabus"
    reviewed: Literal[False] = False
    sections: list[str] = Field(min_length=1, max_length=8)


class RubricSnapshotCriterion(Closed):
    id: str
    title: str
    guide: str
    weight: int
    self_check: str


class RubricSnapshot(Closed):
    """A frozen copy of the owner's practice rubric at load time.

    It is a self-review aid, not an official marking scheme, and later rubric
    edits never mutate a snapshot already handed out.
    """

    label: Literal["Practice rubric snapshot"] = "Practice rubric snapshot"
    revision: int
    late_penalty_pct: int
    criteria: list[RubricSnapshotCriterion] = Field(min_length=1, max_length=6)


class SociologyTemplatesOut(Closed):
    templates: list[ThinkerTemplate] = Field(max_length=10)
    rubric_snapshot: RubricSnapshot
    note: Literal[
        "Titles only from the owner-supplied syllabus; unreviewed. Write the content from your own sources."
    ] = "Titles only from the owner-supplied syllabus; unreviewed. Write the content from your own sources."


def templates(paper: Paper | None = None) -> list[ThinkerTemplate]:
    return [
        ThinkerTemplate(node_id=node_id, paper=row_paper, title=title, sections=list(SECTIONS))
        for node_id, row_paper, title in _TITLES
        if paper is None or row_paper == paper
    ]


def rubric_snapshot(conn: sqlite3.Connection) -> RubricSnapshot:
    rubric = read_rubric(conn)
    return RubricSnapshot(
        revision=rubric.revision,
        late_penalty_pct=rubric.late_penalty_pct,
        criteria=[
            RubricSnapshotCriterion(
                id=criterion.id,
                title=criterion.title,
                guide=criterion.guide,
                weight=criterion.weight,
                self_check=_SELF_CHECKS.get(criterion.id, criterion.guide),
            )
            for criterion in rubric.criteria
        ],
    )


def load(conn: sqlite3.Connection, paper: Paper | None = None) -> SociologyTemplatesOut:
    return SociologyTemplatesOut(templates=templates(paper), rubric_snapshot=rubric_snapshot(conn))
