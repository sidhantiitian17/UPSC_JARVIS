from __future__ import annotations

import sqlite3
from collections.abc import Callable
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.state import AppState
from jarvis.syllabus import custom_optional, optional_store, owner_review, source_reference
from jarvis.syllabus.active_ontology import CheckedRoster, authority_write, checked_roster, roster_digest
from jarvis.syllabus.ontology import (
    PACKAGED_SYLLABUS_FILES,
    OntologyError,
    build_tree,
    effective_nodes,
    load_ontology,
    sync_ontology,
)


class SyllabusNodeOut(BaseModel):
    id: str
    parent_id: str | None
    title: str
    kind: str
    paper: str | None
    reviewed: bool
    source: str
    target_pages: int | None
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
                return custom_optional.preview(
                    state.conn,
                    body,
                    roster=roster,
                    owned_ids=optional_store.known_ids(state.conn),
                    active_ids={node.id for node in optional_store.active_nodes(state.conn)},
                )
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

    def current_roster() -> CheckedRoster:
        roster = checked_roster(state.conn, available=state.ontology_available)
        if roster is None:
            raise HTTPException(409, "The syllabus is not loaded. Reload the syllabus files first.")
        return roster

    def change(expected_roster: str, mutate: Callable[[sqlite3.Connection], None]) -> None:
        """Save one owner decision and refresh the active syllabus, both or neither.

        The files are read again because they hold the untouched baseline. If they no longer give the
        syllabus the owner was looking at, nothing is saved.
        """
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(503, "The local database is busy; reopen the app.")
            try:
                nodes = load_ontology(
                    syllabus_dir, required_files=PACKAGED_SYLLABUS_FILES if strict_config else ()
                )
            except OntologyError as exc:
                raise HTTPException(422, str(exc)) from exc
            try:
                with authority_write(state.conn):
                    roster = current_roster()
                    if roster.roster_sha256 != expected_roster:
                        raise HTTPException(409, "The syllabus changed since you opened this. Look again.")
                    if roster_digest(effective_nodes(state.conn, nodes)) != roster.roster_sha256:
                        raise HTTPException(409, "The syllabus files changed on disk. Reload them first.")
                    mutate(state.conn)
                    sync_ontology(state.conn, nodes)
            except KeyError as exc:
                raise HTTPException(404, "That item is not in the active syllabus.") from exc
            except (owner_review.ReviewConflict, custom_optional.Conflict) as exc:
                raise HTTPException(409, str(exc)) from exc
            except (sqlite3.Error, ValueError, RuntimeError) as exc:
                raise HTTPException(503, "Could not save this; nothing was changed.") from exc

    def owner_status() -> owner_review.OwnerStatus:
        with state.lock:
            roster = checked_roster(state.conn, available=state.ontology_available)
            return owner_review.status(state.conn, roster_sha256=roster.roster_sha256 if roster else None)

    @router.get("/owner-review", response_model=owner_review.OwnerStatus)
    def review_status():
        return owner_status()

    @router.get("/owner-review/branch/{node_id}", response_model=owner_review.BranchOut)
    def review_branch(node_id: str):
        with state.lock:
            roster = current_roster()
            try:
                return owner_review.branch(state.conn, node_id, roster_sha256=roster.roster_sha256)
            except KeyError as exc:
                raise HTTPException(404, "That item is not in the active syllabus.") from exc

    @router.post("/owner-review", response_model=owner_review.OwnerStatus)
    def review(body: owner_review.ReviewIn):
        change(
            body.expected_roster_sha256,
            lambda conn: owner_review.set_reviewed(conn, body.node_ids, body.reviewed),
        )
        return owner_status()

    @router.put("/owner-review/targets/{node_id}", response_model=owner_review.OwnerStatus)
    def target(node_id: str, body: owner_review.TargetIn):
        change(
            body.expected_roster_sha256,
            lambda conn: owner_review.set_target(conn, node_id, body.target_pages),
        )
        return owner_status()

    @router.delete("/owner-review/lapsed/{node_id}", response_model=owner_review.OwnerStatus)
    def forget(node_id: str):
        with state.lock:
            current_roster()
            try:
                with authority_write(state.conn):
                    owner_review.forget_lapsed(state.conn, node_id)
            except KeyError as exc:
                raise HTTPException(404, "There is no saved choice for this item.") from exc
            except owner_review.ReviewConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            except (sqlite3.Error, RuntimeError) as exc:
                raise HTTPException(503, "Could not remove this; nothing was changed.") from exc
            return owner_status()

    @router.get("/custom-optional", response_model=optional_store.OptionalStatusOut)
    def optional_status():
        with state.lock:
            return optional_store.status(state.conn)

    def store(action: Callable[[], object]) -> optional_store.OptionalStatusOut:
        with state.lock:
            try:
                with authority_write(state.conn):
                    action()
            except KeyError as exc:
                raise HTTPException(404, "That saved version does not exist.") from exc
            except custom_optional.Conflict as exc:
                raise HTTPException(409, str(exc)) from exc
            except (sqlite3.Error, RuntimeError) as exc:
                raise HTTPException(503, "Could not save this; nothing was changed.") from exc
            except (ValueError, TypeError, RecursionError) as exc:
                raise HTTPException(422, "Invalid bounded custom optional syllabus.") from exc
            return optional_store.status(state.conn)

    @router.post(
        "/custom-optional/versions",
        response_model=optional_store.OptionalStatusOut,
        openapi_extra=_closed_request_schema(optional_store.SaveIn),
    )
    async def optional_save(request: Request):
        body = await _streamed_body(
            request,
            optional_store.SaveIn,
            max_bytes=6 * custom_optional.MAX_TEXT + 1024,
            error="Invalid custom optional save request.",
        )
        return await run_in_threadpool(store, lambda: optional_store.save(state.conn, body))

    @router.delete(
        "/custom-optional/versions/{overlay_digest}", response_model=optional_store.OptionalStatusOut
    )
    def optional_remove(overlay_digest: str):
        return store(lambda: optional_store.remove(state.conn, overlay_digest))

    @router.put("/custom-optional/active", response_model=optional_store.OptionalStatusOut)
    def optional_switch(body: optional_store.OptionalSwitchIn):
        change(
            body.expected_roster_sha256,
            lambda conn: optional_store.switch(conn, body.overlay_digest),
        )
        return optional_status()

    @router.post("/custom-optional/rollback", response_model=optional_store.OptionalStatusOut)
    def optional_rollback(body: optional_store.RollbackIn):
        change(
            body.expected_roster_sha256,
            lambda conn: optional_store.roll_back(conn, body.expected_active),
        )
        return optional_status()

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
