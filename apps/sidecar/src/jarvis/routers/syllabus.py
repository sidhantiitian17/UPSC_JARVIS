from __future__ import annotations

import sqlite3
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.state import AppState
from jarvis.syllabus import custom_optional, source_reference
from jarvis.syllabus.active_ontology import authority_write, checked_roster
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

    def custom_preview(body: custom_optional.Input):
        headers = {"Cache-Control": "no-store"}
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(503, "Local syllabus preview unavailable.", headers=headers)
            state.conn.execute("begin")
            try:
                roster = checked_roster(state.conn, available=state.ontology_available)
                if roster is None:
                    raise custom_optional.Conflict(
                        "Current loaded ontology unavailable; reload before review."
                    )
                return custom_optional.preview(state.conn, body, roster=roster)
            except custom_optional.Conflict as exc:
                raise HTTPException(409, str(exc), headers=headers) from exc
            except (ValueError, TypeError, RecursionError) as exc:
                raise HTTPException(
                    422, "Invalid bounded custom optional syllabus.", headers=headers
                ) from exc
            finally:
                state.conn.execute("rollback")

    @router.post(
        "/custom-optional/preview",
        response_model=custom_optional.Preview,
        openapi_extra=_closed_request_schema(custom_optional.Input),
    )
    async def preview_custom_optional(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            custom_optional.Input,
            max_bytes=6 * custom_optional.MAX_TEXT + 1024,
            error="Invalid custom optional preview request.",
        )
        try:
            return await run_in_threadpool(custom_preview, body)
        except sqlite3.Error as exc:
            raise HTTPException(
                503, "Local syllabus preview unavailable.", headers={"Cache-Control": "no-store"}
            ) from exc

    @router.get("/tree", response_model=list[SyllabusNodeOut])
    def tree() -> list[dict]:
        with state.lock:
            return build_tree(state.conn)

    @router.get("/source-reference/{node_id}", response_model=source_reference.Status)
    def source_status(node_id: str, response: Response):
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            try:
                with authority_write(state.conn):
                    roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                    return source_reference.read(state.conn, node_id, roster=roster)
            except source_reference.RosterIntegrityConflict:
                state.invalidate_ontology()
                # Historical record remains clearable even when ontology authority fails.
                return source_reference.read(state.conn, node_id, roster=None)
            except (sqlite3.Error, RuntimeError) as exc:
                state.invalidate_ontology()
                raise HTTPException(503, "Syllabus reference unavailable; reload later.") from exc

    @router.post("/source-reference/{node_id}/preview")
    def source_preview(node_id: str, body: source_reference.SourceRef):
        with state.lock:
            try:
                with authority_write(state.conn):
                    roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                    return source_reference.source_preview(state.conn, node_id, body, roster=roster)
            except source_reference.RosterIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from exc
            except (sqlite3.Error, RuntimeError) as exc:
                state.invalidate_ontology()
                raise HTTPException(503, "Syllabus reference unavailable; reload later.") from exc

    @router.put("/source-reference/{node_id}", response_model=source_reference.Status)
    def source_save(node_id: str, body: source_reference.SaveRef):
        with state.lock:
            try:
                with authority_write(state.conn):
                    roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                    return source_reference.save(state.conn, node_id, body, roster=roster)
            except source_reference.RosterIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from exc
            except (sqlite3.Error, RuntimeError) as exc:
                state.invalidate_ontology()
                raise HTTPException(503, "Syllabus reference unavailable; reload later.") from exc

    @router.delete("/source-reference/{node_id}", status_code=204)
    def source_delete(node_id: str, body: source_reference.RemoveRef):
        with state.lock:
            try:
                with authority_write(state.conn):
                    source_reference.clear(state.conn, node_id, body)
            except (sqlite3.Error, RuntimeError) as exc:
                raise HTTPException(503, "Could not clear mapping; refresh before retrying.") from exc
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
