from __future__ import annotations

import json
from typing import TypeVar

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.external_mocks import service
from jarvis.state import AppState

_REQUEST_BYTES = service.MAX_CSV_BYTES * 6 + 1024


class ExternalMockCsvIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    csv: str = Field(max_length=service.MAX_CSV_BYTES)


class ExternalMockSaveIn(ExternalMockCsvIn):
    preview_token: str = Field(min_length=64, max_length=64)


class ExternalMockResult(BaseModel):
    date: str
    title: str
    score: str
    max_score: str


class ExternalMockHistory(BaseModel):
    results: list[ExternalMockResult]


class ExternalMockPreview(ExternalMockHistory):
    preview_token: str
    duplicate_count: int
    already_saved_count: int


class ExternalMockSaveOut(BaseModel):
    inserted_count: int
    duplicate_count: int


_CsvModel = TypeVar("_CsvModel", bound=ExternalMockCsvIn)


def _request_schema(model: type[ExternalMockCsvIn]) -> dict:
    return {
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": model.model_json_schema()}},
        }
    }


async def _read_body(request: Request, model: type[_CsvModel]) -> _CsvModel:
    # Bound the serialized JSON before buffering and do not echo private CSV on validation errors.
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Send the local CSV as JSON.")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > _REQUEST_BYTES:
            raise HTTPException(413, "Choose a CSV no larger than 64 KiB.")
        body.extend(chunk)
    try:
        return model.model_validate(json.loads(body))
    except (ValidationError, UnicodeError, ValueError, RecursionError):
        raise HTTPException(422, "Choose a valid UTF-8 CSV no larger than 64 KiB.") from None


def _parse(text: str) -> service.Batch:
    try:
        return service.parse_csv(text)
    except service.InvalidCsv as error:
        raise HTTPException(422, str(error)) from None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/insights/external-mocks", tags=["insights"])

    def inspect(batch: service.Batch) -> tuple[str, int]:
        with state.lock:
            return service.preview_token(state.conn, batch), service.already_saved_count(state.conn, batch)

    def save(batch: service.Batch, token: str) -> dict[str, int]:
        with state.lock:
            return service.save_batch(state.conn, batch, token)

    @router.get("", response_model=ExternalMockHistory)
    def get_external_mock_results() -> dict:
        with state.lock:
            return {"results": service.results(state.conn)}

    @router.post(
        "/preview", response_model=ExternalMockPreview, openapi_extra=_request_schema(ExternalMockCsvIn)
    )
    async def preview_external_mocks(request: Request) -> dict:
        body = await _read_body(request, ExternalMockCsvIn)
        batch = _parse(body.csv)
        token, existing = await run_in_threadpool(inspect, batch)
        return {
            "results": [row.public() for row in batch.results],
            "preview_token": token,
            "duplicate_count": batch.duplicate_count,
            "already_saved_count": existing,
        }

    @router.post(
        "/save", response_model=ExternalMockSaveOut, openapi_extra=_request_schema(ExternalMockSaveIn)
    )
    async def save_external_mocks(request: Request) -> dict:
        body = await _read_body(request, ExternalMockSaveIn)
        batch = _parse(body.csv)
        try:
            return await run_in_threadpool(save, batch, body.preview_token)
        except (service.HistoryFull, service.StalePreview) as error:
            raise HTTPException(409, str(error)) from None

    return router
