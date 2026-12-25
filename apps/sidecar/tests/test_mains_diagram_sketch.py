"""M7.18 remainder: saved diagram scene (nodes/edges/strokes) per template.

Migration 0045 (placeholder; final number confirmed at push) is renumbered ahead of the 0040-0044 migrations from other groups, so these tests apply its SQL
directly instead of running the full migration chain (which refuses gaps
until the earlier migrations land at integration).
"""

from __future__ import annotations

import re
import sqlite3
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jarvis.mains import diagram_sketch as ds
from jarvis.routers import mains as mains_router

MIGRATION = Path(__file__).parents[1] / "src/jarvis/db/migrations/0045_mains_diagram_sketch.sql"


def _section(name: str) -> str:
    text = MIGRATION.read_text(encoding="utf-8")
    parts = re.split(r"(?m)^-- (up|down)\s*$", text)
    return dict(zip(parts[1::2], parts[2::2], strict=False))[name]


@pytest.fixture()
def conn() -> sqlite3.Connection:
    connection = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
    connection.row_factory = sqlite3.Row
    connection.executescript(_section("up"))
    return connection


def scene(**overrides) -> ds.DiagramScene:
    body = {
        "nodes": [
            {"id": "n1", "label": "Cause", "x": 78, "y": 105},
            {"id": "n2", "label": "Outcome", "x": 382, "y": 105},
        ],
        "edges": [{"from_node": "n1", "to_node": "n2"}],
        "strokes": [{"points": [{"x": 10, "y": 10}, {"x": 40, "y": 30}]}],
    }
    body.update(overrides)
    return ds.DiagramScene.model_validate(body)


def test_save_read_roundtrip_per_template(conn):
    assert ds.read(conn, "flowchart") is None
    saved = ds.save(conn, "flowchart", ds.DiagramSketchEdit(revision=None, scene=scene()))
    assert saved.template == "flowchart"
    assert saved.revision == 0
    assert saved.scene == scene()
    # Other templates stay empty: one saved sketch per template.
    assert ds.read(conn, "hub") is None
    again = ds.save(
        conn,
        "flowchart",
        ds.DiagramSketchEdit(revision=0, scene=scene(strokes=[])),
    )
    assert again.revision == 1
    assert ds.read(conn, "flowchart").scene.strokes == []


def test_stale_revision_conflicts_and_remove(conn):
    ds.save(conn, "timeline", ds.DiagramSketchEdit(revision=None, scene=scene()))
    with pytest.raises(ds.Conflict):
        ds.save(conn, "timeline", ds.DiagramSketchEdit(revision=None, scene=scene()))
    with pytest.raises(ds.Conflict):
        ds.remove(conn, "timeline", ds.DiagramSketchDelete(revision=7))
    ds.remove(conn, "timeline", ds.DiagramSketchDelete(revision=0))
    assert ds.read(conn, "timeline") is None
    with pytest.raises(ds.Conflict):
        ds.remove(conn, "timeline", ds.DiagramSketchDelete(revision=0))


@pytest.mark.parametrize(
    "body",
    [
        {"edges": [{"from_node": "n1", "to_node": "ghost"}]},
        {"edges": [{"from_node": "n1", "to_node": "n1"}]},
        {
            "edges": [
                {"from_node": "n1", "to_node": "n2"},
                {"from_node": "n1", "to_node": "n2"},
            ]
        },
        {"nodes": [{"id": "n1", "label": "x" * 25, "x": 1, "y": 1}]},
        {"nodes": [{"id": "n1", "label": "a", "x": 461, "y": 1}]},
        {"nodes": [{"id": "n1", "label": "a", "x": 1, "y": -1}]},
        {
            "nodes": [
                {"id": "n1", "label": "a", "x": 1, "y": 1},
                {"id": "n1", "label": "b", "x": 2, "y": 2},
            ]
        },
        {"nodes": []},
        {"strokes": [{"points": []}]},
        {"strokes": [{"points": [{"x": 0, "y": 999}]}]},
    ],
)
def test_scene_validation_rejects_unsafe_scenes(body):
    with pytest.raises(ValidationError):
        scene(**body)


def test_migration_down_drops_table(conn):
    conn.executescript(_section("down"))
    tables = {row[0] for row in conn.execute("select name from sqlite_schema where type='table'")}
    assert "mains_diagram_sketch" not in tables


def test_routes_save_load_delete_and_conflict(conn):
    state = SimpleNamespace(conn=conn, lock=threading.Lock())
    app = FastAPI()
    app.include_router(mains_router.build_router(state))
    client = TestClient(app)

    assert client.get("/mains/diagram-sketches/flowchart").json() is None
    payload = {"revision": None, "scene": scene().model_dump()}
    put = client.put("/mains/diagram-sketches/flowchart", json=payload)
    assert put.status_code == 200, put.text
    assert put.json()["revision"] == 0
    got = client.get("/mains/diagram-sketches/flowchart")
    assert got.json()["scene"] == payload["scene"]
    # Stale write is refused, unknown template is refused.
    assert client.put("/mains/diagram-sketches/flowchart", json=payload).status_code == 409
    assert client.get("/mains/diagram-sketches/nope").status_code == 422
    bad = {"revision": 0, "scene": {**payload["scene"], "edges": [{"from_node": "n1", "to_node": "ghost"}]}}
    assert client.put("/mains/diagram-sketches/flowchart", json=bad).status_code == 422
    deleted = client.request("DELETE", "/mains/diagram-sketches/flowchart", json={"revision": 0})
    assert deleted.status_code == 204
    assert client.get("/mains/diagram-sketches/flowchart").json() is None
