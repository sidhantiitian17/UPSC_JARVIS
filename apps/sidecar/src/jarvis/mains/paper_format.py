"""Owner-reviewed paper manifest validation; no import, grade, clock or attempt."""

from __future__ import annotations

import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

PaperType = Literal["qualifying-hindi", "qualifying-english", "sociology-i", "sociology-ii", "essay"]
GroupId = Annotated[str, StringConstraints(pattern=r"^Q[1-9][0-9]?$")]
PartId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Part(Closed):
    part_id: PartId
    marks: int = Field(ge=1, le=300)

    @field_validator("part_id")
    @classmethod
    def readable_identifier(cls, value: str) -> str:
        # Owner may use Hindi labels; permit visible letters, marks and digits.
        if not all(unicodedata.category(c)[0] in "LMN" or c in "-.()" for c in value):
            raise ValueError("Use a short visible part identifier.")
        if not any(unicodedata.category(c)[0] in "LN" for c in value):
            raise ValueError("A part identifier needs a letter or number.")
        return value


class Group(Closed):
    group_id: GroupId
    section: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None
    selected: bool
    parts: list[Part] = Field(min_length=1, max_length=30)

    @field_validator("section")
    @classmethod
    def readable_section(cls, value: str | None) -> str | None:
        if value is not None and not all(c.isprintable() for c in value):
            raise ValueError("Use a visible section label.")
        return value


class PaperFormatIn(Closed):
    paper: PaperType
    year: int = Field(ge=2016, le=2026)
    source_locator: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    owner_reviewed: bool
    has_within_group_alternatives: bool
    groups: list[Group] = Field(min_length=1, max_length=30)

    @field_validator("source_locator")
    @classmethod
    def readable_source(cls, value: str) -> str:
        if not all(c.isprintable() for c in value):
            raise ValueError("Use a visible owner source label.")
        return value


class PaperFormatOut(Closed):
    paper: PaperType
    year: int
    source_locator: str
    groups: list[Group]
    available_marks: int
    selected_marks: int
    selected_groups: int
    nominal_duration_minutes: Literal[180] = 180
    preview_only: Literal[True] = True


def _canonical(value: str) -> str:
    return unicodedata.normalize("NFC", value).casefold()


def preview(body: PaperFormatIn) -> PaperFormatOut:
    if not body.owner_reviewed:
        raise ValueError("Confirm the exact paper edition, format and complete group/part list first.")
    if body.has_within_group_alternatives:
        raise ValueError(
            "Within-group alternatives are not supported; do not flatten them into required parts."
        )
    if sum(len(g.parts) for g in body.groups) > 128:
        raise ValueError("Use at most 128 distinct entered parts.")
    groups = {group.group_id: group for group in body.groups}
    if len(groups) != len(body.groups):
        raise ValueError("Question group IDs must be distinct.")
    for group in groups.values():
        ids = [_canonical(part.part_id) for part in group.parts]
        if len(ids) != len(set(ids)):
            raise ValueError("Within a question group, part identifiers must be distinct.")
        if "whole" in ids and len(ids) != 1:
            raise ValueError("Whole-question marks cannot be combined with part marks.")
    totals = {group_id: sum(part.marks for part in group.parts) for group_id, group in groups.items()}
    selected = {group_id for group_id, group in groups.items() if group.selected}
    available_marks = sum(totals.values())
    selected_marks = sum(totals[group_id] for group_id in selected)

    if body.paper.startswith("sociology"):
        a, b = {f"Q{i}" for i in range(1, 5)}, {f"Q{i}" for i in range(5, 9)}
        if groups.keys() != a | b:
            raise ValueError("This supported Sociology format requires exact groups Q1 to Q8.")
        if any(groups[g].section != "A" for g in a) or any(groups[g].section != "B" for g in b):
            raise ValueError("In this format Q1–Q4 belong to A and Q5–Q8 to B.")
        if any(marks != 50 for marks in totals.values()):
            raise ValueError("Every Sociology question group must total 50 marks.")
        extra = selected - {"Q1", "Q5"}
        if (
            len(selected) != 5
            or not {"Q1", "Q5"}.issubset(selected)
            or not (extra & a)
            or not (extra & b)
            or selected_marks != 250
        ):
            raise ValueError("Select Q1 and Q5, plus three other groups with at least one from each section.")
    elif body.paper == "essay":
        # Supported template only: the owner reviewed the chosen edition and
        # entered all candidate essays. The number/order of choices is not an
        # inferred official roster for any year.
        if any(
            group.section not in ("A", "B")
            or len(group.parts) != 1
            or group.parts[0].part_id != "whole"
            or group.parts[0].marks != 125
            for group in groups.values()
        ):
            raise ValueError(
                "This Essay format requires each candidate in section A or B, one whole 125-mark part."
            )
        if (
            len(selected) != 2
            or {groups[group_id].section for group_id in selected} != {"A", "B"}
            or selected_marks != 250
        ):
            raise ValueError("Select one whole Essay candidate from section A and one from section B.")
    elif selected != groups.keys() or available_marks != 300:
        raise ValueError(
            "This qualifying format requires all entered groups and parts, totaling exactly 300 marks."
        )

    return PaperFormatOut(
        paper=body.paper,
        year=body.year,
        source_locator=body.source_locator,
        groups=body.groups,
        selected_marks=selected_marks,
        available_marks=available_marks,
        selected_groups=len(selected),
    )
