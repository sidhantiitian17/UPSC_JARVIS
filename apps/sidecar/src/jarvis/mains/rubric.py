"""Local versioned self-review rubric. It is not an official UPSC scoring scheme."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction

SETTING_KEY = "mains_rubric_v1"
Weight = Annotated[int, Field(strict=True, ge=1, le=100)]
Penalty = Annotated[int, Field(strict=True, ge=0, le=25)]


class RubricCriterion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z]+$")
    title: str
    guide: str
    weight: Weight


class RubricDefinition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[1]
    criteria: list[RubricCriterion]


class MainsRubricEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)
    weights: dict[str, Weight] = Field(max_length=6)
    late_penalty_pct: Penalty | None = None


class MainsRubricOut(RubricDefinition):
    label: Literal["Practice rubric"] = "Practice rubric"
    revision: int
    late_penalty_pct: Penalty = 0


class StaleRubric(ValueError):
    """The owner must reload before overwriting a newer revision."""


@lru_cache(maxsize=1)
def _defaults() -> RubricDefinition:
    path = Path(__file__).with_name("default_rubric.yaml")
    model = RubricDefinition.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    defaults = {criterion.id: criterion.weight for criterion in model.criteria}
    if len(defaults) != 6 or len(model.criteria) != 6 or sum(defaults.values()) != 100:
        raise RuntimeError("Bundled Mains rubric must have six distinct criteria totaling 100.")
    return model


def read_rubric(conn: sqlite3.Connection) -> MainsRubricOut:
    base = _defaults()
    row = conn.execute("select value_json from setting where key = ?", (SETTING_KEY,)).fetchone()
    if row is None:
        return MainsRubricOut(**base.model_dump(), revision=0)
    saved = MainsRubricEdit.model_validate_json(row["value_json"])
    _check_weights(saved.weights)
    return MainsRubricOut(
        schema_version=base.schema_version,
        revision=saved.revision,
        late_penalty_pct=saved.late_penalty_pct or 0,
        criteria=[c.model_copy(update={"weight": saved.weights[c.id]}) for c in base.criteria],
    )


def _check_weights(weights: dict[str, int]) -> None:
    if weights.keys() != {criterion.id for criterion in _defaults().criteria}:
        raise ValueError("Set a weight for each of the six listed criteria only.")
    if sum(weights.values()) != 100:
        raise ValueError("Practice rubric weights must total 100.")


def preview_rubric(conn: sqlite3.Connection, edit: MainsRubricEdit) -> MainsRubricOut:
    _check_weights(edit.weights)
    current = read_rubric(conn)
    if edit.revision != current.revision:
        raise StaleRubric("Rubric changed. Reload it before saving your edit.")
    penalty = current.late_penalty_pct if edit.late_penalty_pct is None else edit.late_penalty_pct
    return current.model_copy(
        update={
            "late_penalty_pct": penalty,
            "criteria": [c.model_copy(update={"weight": edit.weights[c.id]}) for c in current.criteria],
        }
    )


def weighted_pct(rubric: MainsRubricOut, ratings: Mapping[str, float]) -> float:
    """Ratings from 0 to 4 per criterion as a percentage, by the owner's weights."""
    return sum(c.weight * ratings[c.id] for c in rubric.criteria) / 4


def save_rubric(conn: sqlite3.Connection, edit: MainsRubricEdit) -> MainsRubricOut:
    with transaction(conn):
        proposal = preview_rubric(conn, edit)
        current = read_rubric(conn)
        if proposal == current:
            return current
        saved = {
            "revision": current.revision + 1,
            "weights": edit.weights,
            "late_penalty_pct": proposal.late_penalty_pct,
        }
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json = excluded.value_json",
            (SETTING_KEY, json.dumps(saved)),
        )
        return read_rubric(conn)
