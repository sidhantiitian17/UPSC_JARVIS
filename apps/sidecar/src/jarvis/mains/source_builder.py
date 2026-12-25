"""Deterministic private practice question from explicitly reviewed local source.

No model inference or official/answer generation. The owner reviews an exact
prompt before creating an ordinary historical manual-authored bank entry.
"""

import sqlite3
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

from jarvis.library.compare import Digest
from jarvis.mains import practice, question_bank
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster, active_node, digest

NodeId = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")]
Prompt = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Directive = Literal["Discuss", "Analyse", "Evaluate"]


class TemplateInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    node_id: NodeId
    directive: Directive
    marks: practice.MARK_TARGET
    edited_prompt: Prompt | None = None


class SaveTemplate(TemplateInput):
    edited_prompt: Prompt
    review_digest: Digest
    confirmed: bool
    allow_private_use: bool


class TemplatePreview(BaseModel):
    status: Literal["offline-practice-template"] = "offline-practice-template"
    node_id: NodeId
    node_title: str
    directive: Directive
    marks: practice.MARK_TARGET
    target_words: int
    duration_seconds: int
    prompt: Prompt
    source: source_reference.SourceEvidence
    review_digest: Digest


_TEMPLATES = {
    "Discuss": (
        "Discuss the main aspects of {topic}, using evidence from your reviewed local source "
        "and distinguishing your own reasoning."
    ),
    "Analyse": (
        "Analyse the key issues in {topic}, relating your reasoning to evidence in your "
        "reviewed local source."
    ),
    "Evaluate": (
        "Evaluate the issues in {topic}, weighing the reviewed local source against your "
        "own reasoned assessment."
    ),
}


def preview(
    conn: sqlite3.Connection, body: TemplateInput, *, roster: CheckedRoster | None
) -> TemplatePreview:
    active = active_node(conn, body.node_id, roster=roster, kind="microtheme", require_reviewed=True)
    if active is None:
        raise practice.PracticeConflict("Select a currently loaded, reviewed microtheme first.")
    current = source_reference.read(conn, body.node_id, roster=roster)
    source = current.source
    if current.status != "owner-mapped" or source is None or current.mapping_revision is None:
        raise practice.PracticeConflict("Review the current local source mapping first.")
    topic = active.path[-1]["title"]
    prompt = body.edited_prompt or _TEMPLATES[body.directive].format(topic=topic)
    if len(topic) > 1800 or len(prompt) > 2000:
        raise ValueError("Selected topic or practice prompt is too long.")
    seconds, words = practice.PRACTICE_TARGETS[body.marks]
    receipt = digest(
        [
            "mains-source-template-v1",
            body.node_id,
            body.directive,
            body.marks,
            prompt,
            active.generation,
            active.roster_sha256,
            active.lineage_sha256,
            source.model_dump(),
        ]
    )
    return TemplatePreview(
        node_id=body.node_id,
        node_title=topic,
        directive=body.directive,
        marks=body.marks,
        target_words=words,
        duration_seconds=seconds,
        prompt=prompt,
        source=source,
        review_digest=receipt,
    )


def save(
    conn: sqlite3.Connection, body: SaveTemplate, *, roster: CheckedRoster | None
) -> question_bank.MainsQuestionOut:
    if not body.confirmed or not body.allow_private_use:
        raise ValueError("Confirm the exact edited question and permission for private source use.")
    checked = preview(conn, body, roster=roster)
    if checked.review_digest != body.review_digest:
        raise practice.PracticeConflict(
            "The question or source changed. Review the exact current preview again."
        )
    source = checked.source
    # Historical free-text attribution is not current source verification. Do
    # not store the source quote, filename, new setting or a second answer.
    attribution = (
        f"Offline owner-approved template; local source verified at save only, not current or official. "
        f"Node {body.node_id}; PDF {source.document_id}/page {source.page}/chunk {source.chunk_id}; "
        f"source digest {source.source_digest}"
    )
    entry = question_bank.MainsQuestionInput(
        prompt=checked.prompt,
        topic=body.node_id,
        marks=body.marks,
        provenance="manual-authored",
        attribution=attribution,
    )
    return question_bank.create_question_in_transaction(conn, entry, origin="generated")
