from __future__ import annotations

import sqlite3
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from jarvis.state import AppState
from jarvis.syllabus import source_reference
from jarvis.syllabus.ontology import (
    PACKAGED_SYLLABUS_FILES,
    OntologyError,
    build_tree,
    load_ontology,
)


class SyllabusNodeOut(BaseModel):
    id: str
    parent_id: str | None
    title: str
    kind: str
    paper: str | None
    reviewed: bool
    source: str
    children: list[SyllabusNodeOut]


class ReloadOut(BaseModel):
    upserted: int
    pruned: int
    kept_linked: int


def build_router(state: AppState, syllabus_dir: Path, *, strict_config: bool = False) -> APIRouter:
    router = APIRouter(prefix="/syllabus", tags=["syllabus"])

    @router.get("/tree", response_model=list[SyllabusNodeOut])
    def tree() -> list[dict]:
        with state.lock:
            return build_tree(state.conn)

    @router.get("/source-reference/{node_id}", response_model=source_reference.Status)
    def source_status(node_id: str):
        with state.lock:
            return source_reference.read(state.conn, node_id)

    @router.post("/source-reference/{node_id}/preview")
    def source_preview(node_id: str, body: source_reference.SourceRef):
        with state.lock:
            return source_reference.source_preview(state.conn, node_id, body)

    @router.put("/source-reference/{node_id}", response_model=source_reference.Status)
    def source_save(node_id: str, body: source_reference.SaveRef):
        with state.lock:
            return source_reference.save(state.conn, node_id, body)

    @router.delete("/source-reference/{node_id}", status_code=204)
    def source_delete(node_id: str, body: source_reference.RemoveRef):
        with state.lock:
            source_reference.clear(state.conn, node_id, body)
        return Response(status_code=204)

    @router.post("/reload", response_model=ReloadOut)
    def reload() -> dict[str, int]:
        with state.lock:
            try:
                nodes = load_ontology(
                    syllabus_dir, required_files=PACKAGED_SYLLABUS_FILES if strict_config else ()
                )
                return state.apply_ontology(nodes)
            except OntologyError as e:
                state.invalidate_ontology()
                raise HTTPException(status_code=422, detail=str(e)) from e
            except (sqlite3.Error, ValueError, RuntimeError) as e:
                state.invalidate_ontology()
                raise HTTPException(
                    status_code=503, detail="Active ontology unavailable; reload later."
                ) from e

    return router
