"""The reviewed phone export as an Anki deck file (specs/phone-pack.feature)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from jarvis.review import phone_export
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.routers.review_access import review_access
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/review/phone-pack", tags=["review"])

    def run(body: phone_export.Materialize) -> phone_export.PackReceipt:
        try:
            with review_access(state):
                state.conn.execute("begin")
                try:
                    return phone_export.pack(state.conn, body)
                finally:
                    state.conn.execute("rollback")
        except phone_export.Conflict as error:
            raise HTTPException(409, str(error)) from None
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid or oversized private export selection.") from None

    @router.post(
        "/materialize",
        response_model=phone_export.PackReceipt,
        openapi_extra=_closed_request_schema(phone_export.Materialize),
    )
    async def phone_pack_materialize(request: Request, response: Response) -> phone_export.PackReceipt:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            phone_export.Materialize,
            max_bytes=32 * 1024,
            error="Invalid or oversized private export selection.",
        )
        return await run_in_threadpool(run, body)

    return router
