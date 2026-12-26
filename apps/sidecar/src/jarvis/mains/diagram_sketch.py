"""Owner-saved diagram scene per template (M7.18 remainder).

The trainer stays transient by default; a scene is stored only when the
learner explicitly saves it. One saved sketch per template, revision-checked
so a stale screen cannot overwrite a newer save. No score, XP or model call.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Template = Literal["flowchart", "hub", "comparison", "timeline"]
# DiagramScene coordinates live in the renderer's 460x210 viewBox.
X = Annotated[float, Field(ge=0, le=460)]
Y = Annotated[float, Field(ge=0, le=210)]
NodeId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,32}$")]


class DiagramPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: X
    y: Y


class DiagramNode(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: NodeId
    label: Annotated[str, StringConstraints(max_length=24)]
    x: X
    y: Y


class DiagramEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_node: NodeId
    to_node: NodeId


class DiagramStroke(BaseModel):
    model_config = ConfigDict(extra="forbid")
    points: list[DiagramPoint] = Field(min_length=1, max_length=512)


class DiagramScene(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nodes: list[DiagramNode] = Field(min_length=1, max_length=24)
    edges: list[DiagramEdge] = Field(max_length=48)
    strokes: list[DiagramStroke] = Field(max_length=64)

    @model_validator(mode="after")
    def _coherent(self) -> DiagramScene:
        ids = [node.id for node in self.nodes]
        if len(set(ids)) != len(ids):
            raise ValueError("DiagramNode ids must be unique.")
        known = set(ids)
        seen: set[tuple[str, str]] = set()
        for edge in self.edges:
            if edge.from_node not in known or edge.to_node not in known:
                raise ValueError("A connection must join two nodes in the scene.")
            if edge.from_node == edge.to_node:
                raise ValueError("A node cannot connect to itself.")
            pair = (edge.from_node, edge.to_node)
            if pair in seen:
                raise ValueError("Duplicate connection.")
            seen.add(pair)
        if sum(len(stroke.points) for stroke in self.strokes) > 4096:
            raise ValueError("Too many stroke points.")
        return self


class DiagramSketchSaved(BaseModel):
    model_config = ConfigDict(extra="forbid")
    template: Template
    revision: int = Field(ge=0, strict=True)
    scene: DiagramScene
    updated_at: str


class DiagramSketchEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int | None = Field(ge=0, strict=True)
    scene: DiagramScene


class DiagramSketchDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0, strict=True)


class Conflict(ValueError):
    pass


def read(conn: sqlite3.Connection, template: Template) -> DiagramSketchSaved | None:
    row = conn.execute(
        "select revision, scene_json, updated_at from mains_diagram_sketch where template=?",
        (template,),
    ).fetchone()
    if row is None:
        return None
    return DiagramSketchSaved(
        template=template,
        revision=row[0],
        scene=DiagramScene.model_validate_json(row[1]),
        updated_at=row[2],
    )


def save(conn: sqlite3.Connection, template: Template, edit: DiagramSketchEdit) -> DiagramSketchSaved:
    current = read(conn, template)
    expected = current.revision if current else None
    if edit.revision != expected:
        raise Conflict("DiagramSketchSaved sketch changed. Load it again before saving.")
    saved = DiagramSketchSaved(
        template=template,
        revision=expected + 1 if expected is not None else 0,
        scene=edit.scene,
        updated_at=datetime.now(UTC).isoformat(),
    )
    conn.execute(
        "insert into mains_diagram_sketch(template, scene_json, revision, updated_at) "
        "values (?,?,?,?) on conflict(template) do update set "
        "scene_json=excluded.scene_json, revision=excluded.revision, "
        "updated_at=excluded.updated_at",
        (template, edit.scene.model_dump_json(), saved.revision, saved.updated_at),
    )
    return saved


def remove(conn: sqlite3.Connection, template: Template, delete: DiagramSketchDelete) -> None:
    current = read(conn, template)
    if current is None or current.revision != delete.revision:
        raise Conflict("DiagramSketchSaved sketch changed. Load it again before deleting.")
    conn.execute("delete from mains_diagram_sketch where template=?", (template,))
