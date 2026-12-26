"""Authenticated current-affairs routes: owner-supplied snapshots and owner-enabled live checks."""

from __future__ import annotations

import asyncio
import json
import math
import sqlite3
from collections.abc import Callable
from datetime import UTC, date, datetime
from pathlib import Path
from secrets import token_hex
from typing import Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, HttpUrl
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.current_affairs import (
    brief,
    daily_quiz,
    digest_ai,
    edition,
    fetcher,
    mains_prompt,
    mixed_revision,
    monthly,
    monthly_compilation,
    notices,
    passage,
    pasted,
    places,
    reading,
    revision,
    tracker,
)
from jarvis.current_affairs import digest as daily
from jarvis.current_affairs import related as study_links
from jarvis.current_affairs.feeds import MAX_FEED_BYTES, FeedError, load_sources, parse_snapshot
from jarvis.current_affairs.service import list_entries, practice_queue, save_entries, syllabus_headlines
from jarvis.db.migrate import transaction
from jarvis.llm import policy
from jarvis.mains import practice, question_bank
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.state import AppState
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import authority_write
from jarvis.vault.writer import VaultError

T = TypeVar("T")

_XML_TYPES = frozenset({"application/xml", "application/rss+xml", "application/atom+xml", "text/xml"})
_JSON_TYPE = "application/json"
# A \\uXXXX escape can use six bytes per decoded character; validate actual feed bytes as well.
_MAX_JSON_BODY_BYTES = 6 * MAX_FEED_BYTES + 32


class CurrentAffairsSourceOut(BaseModel):
    id: str
    name: str
    kind: Literal["feed", "page", "manual"]
    role: Literal["news", "bills", "notices"]
    link_only: bool
    headline_only: bool
    check_every_days: int
    feed_url: HttpUrl | None
    catalogue_url: HttpUrl
    copyright_url: HttpUrl | None
    licence_note: str
    live: fetcher.LiveStatus


class LiveSwitchIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    enabled: bool
    terms_read: bool = False


class LiveFetchIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    opt_in: bool
    source_id: str | None = None


class CurrentAffairsSourcesOut(BaseModel):
    live_fetch_enabled: bool
    sources: list[CurrentAffairsSourceOut]


class CurrentAffairsImportOut(BaseModel):
    inserted: int
    duplicates: int
    skipped: int


class CurrentAffairsEntryOut(BaseModel):
    source_id: str
    source_name: str
    title: str
    url: str
    published_at: str
    provenance: Literal["owner_supplied_snapshot", "publisher_feed"]
    summary: str | None = None


class CurrentAffairsDigestOut(BaseModel):
    day: date | None
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    items: list[CurrentAffairsEntryOut]


class DailyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date


class PracticeQueueEntry(CurrentAffairsEntryOut):
    indexed_links: int
    unresolved_links: int


class PracticeQueueOut(BaseModel):
    day: date
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    page: int
    limit: int
    total: int
    has_more: bool
    items: list[PracticeQueueEntry]


class SyllabusHeadlinesOut(BaseModel):
    node_id: str
    node_title: str
    page: int
    limit: int
    total: int
    has_more: bool
    items: list[CurrentAffairsEntryOut]


async def _snapshot(request: Request) -> bytes:
    if request.headers.get("content-encoding", "identity").lower() != "identity":
        raise HTTPException(415, "compressed snapshots are not supported")
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type not in _XML_TYPES and content_type != _JSON_TYPE:
        raise HTTPException(415, "submit UTF-8 XML or JSON with an xml string")
    limit = _MAX_JSON_BODY_BYTES if content_type == _JSON_TYPE else MAX_FEED_BYTES
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, "snapshot exceeds 512 KiB")
        body.extend(chunk)
    if content_type != _JSON_TYPE:
        return bytes(body)
    try:
        wrapper = json.loads(body.decode("utf-8"))
        if not isinstance(wrapper, dict) or set(wrapper) != {"xml"} or not isinstance(wrapper["xml"], str):
            raise ValueError("invalid snapshot wrapper")
        payload = wrapper["xml"].encode("utf-8")
    except (ValueError, RecursionError) as ex:
        raise HTTPException(422, "submit JSON with only a UTF-8 xml string") from ex
    if len(payload) > MAX_FEED_BYTES:
        raise HTTPException(413, "snapshot exceeds 512 KiB")
    return payload


def _finite_json_number(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Nonfinite coordinates")
    return number


async def _strict_place_json(request: Request) -> None:
    # FastAPI's standard validation error serialization cannot encode malformed
    # JSON number tokens (NaN, Infinity, overflow). Reject them before model validation.
    try:
        json.loads(await request.body(), parse_float=_finite_json_number, parse_constant=_finite_json_number)
    except (ValueError, RecursionError) as exc:
        raise HTTPException(422, "Submit finite JSON coordinates.") from exc


NoticeBody = TypeVar("NoticeBody", bound=BaseModel)


def notice_time() -> datetime:
    return datetime.now(UTC)


def make_fetcher() -> fetcher.Fetcher:
    return fetcher.Fetcher()


def _notice_schema(model: type[BaseModel]) -> dict:
    schema = model.model_json_schema()
    definitions = schema.pop("$defs", {})

    def expand(value):
        if isinstance(value, list):
            return [expand(item) for item in value]
        if isinstance(value, dict):
            if "$ref" in value:
                return expand(definitions[value["$ref"].removeprefix("#/$defs/")])
            return {key: expand(item) for key, item in value.items()}
        return value

    return {"requestBody": {"required": True, "content": {"application/json": {"schema": expand(schema)}}}}


async def _notice_body(request: Request, model: type[NoticeBody], limit: int) -> NoticeBody:
    body = bytearray()
    try:
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            raise ValueError
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(body) + len(chunk) > limit:
                    raise ValueError
                body.extend(chunk)
        return model.model_validate(json.loads(body.decode("utf-8"), object_pairs_hook=notices._unique))
    except (ValueError, TypeError, RecursionError, TimeoutError, ClientDisconnect):
        raise HTTPException(
            422, "Malformed or oversized UPSC notice metadata.", headers={"Cache-Control": "no-store"}
        ) from None


def build_router(state: AppState, sources_path: Path | None = None) -> APIRouter:
    sources = load_sources(sources_path) if sources_path is not None else load_sources()
    live = fetcher.LiveChecks(state, sources, lambda: notice_time(), lambda: make_fetcher())

    router = APIRouter(prefix="/current-affairs", tags=["current-affairs"])
    state.current_affairs_sources = dict(sources)
    compiler = monthly_compilation.Compiler()

    def perform_notice(action: Callable[[], T], *, write: bool) -> T:
        headers = {"Cache-Control": "no-store"}
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(
                    503, "Local notice tracker unavailable; reopen the local engine.", headers=headers
                )
            try:
                if write:
                    with authority_write(state.conn):
                        return action()
                state.conn.execute("begin")
                try:
                    return action()
                finally:
                    state.conn.execute("rollback")
            except notices.Conflict as exc:
                raise HTTPException(409, str(exc), headers=headers) from None
            except KeyError:
                raise HTTPException(404, "Saved notice metadata no longer exists.", headers=headers) from None
            except ValueError as exc:
                raise HTTPException(422, str(exc), headers=headers) from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(503, "Local notice tracker unavailable.", headers=headers) from None

    def with_inbox(snapshot: notices.NoticeSnapshot) -> notices.NoticeSnapshot:
        status = fetcher.statuses(state.conn, sources)
        on = any(status[ident].enabled for ident, source in sources.items() if source.role == "notices")
        return snapshot.model_copy(update={"inbox": notices.inbox(state.conn), "live_fetch_enabled": on})

    def current_notices() -> notices.NoticeSnapshot:
        return with_inbox(notices.view(notices.load(state.conn), notice_time()))

    @router.get("/upsc-notices", response_model=notices.NoticeSnapshot)
    def upsc_notices(response: Response) -> notices.NoticeSnapshot:
        response.headers["Cache-Control"] = "no-store"
        return perform_notice(current_notices, write=False)

    @router.post("/upsc-notices/inbox/{notice_id}/opened", response_model=notices.NoticeSnapshot)
    def open_inbox_notice(notice_id: notices.Digest, response: Response) -> notices.NoticeSnapshot:
        response.headers["Cache-Control"] = "no-store"

        def opened() -> notices.NoticeSnapshot:
            notices.mark_opened(state.conn, notice_id)
            return current_notices()

        return perform_notice(opened, write=True)

    @router.post(
        "/upsc-notices",
        response_model=notices.UpscNoticeImportOut,
        openapi_extra=_notice_schema(notices.UpscNoticeImportIn),
    )
    async def import_upsc_notices(request: Request, response: Response) -> notices.UpscNoticeImportOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _notice_body(request, notices.UpscNoticeImportIn, 1024 * 1024)

        def save() -> notices.UpscNoticeImportOut:
            result = notices.import_items(state.conn, body, notice_time())
            return result.model_copy(update={"snapshot": with_inbox(result.snapshot)})

        return await run_in_threadpool(lambda: perform_notice(save, write=True))

    @router.delete(
        "/upsc-notices/{notice_id}",
        response_model=notices.NoticeSnapshot,
        openapi_extra=_notice_schema(notices.UpscNoticeRemoveIn),
    )
    async def remove_upsc_notice(
        notice_id: notices.Digest, request: Request, response: Response
    ) -> notices.NoticeSnapshot:
        response.headers["Cache-Control"] = "no-store"
        body = await _notice_body(request, notices.UpscNoticeRemoveIn, 4096)
        return await run_in_threadpool(
            lambda: perform_notice(
                lambda: with_inbox(notices.remove(state.conn, notice_id, body, notice_time())), write=True
            )
        )

    @router.get("/sources", response_model=CurrentAffairsSourcesOut)
    def registry() -> dict:
        with state.lock:
            status = fetcher.statuses(state.conn, sources)
        return {
            "live_fetch_enabled": any(row.enabled for row in status.values()),
            "sources": [{**source.model_dump(), "live": status[source.id]} for source in sources.values()],
        }

    @router.put("/sources/{source_id}/live", response_model=CurrentAffairsSourcesOut)
    def switch_source(source_id: str, body: LiveSwitchIn) -> dict:
        source = sources.get(source_id)
        if source is None:
            raise HTTPException(404, "unknown current-affairs source")
        try:
            with state.lock:
                fetcher.set_enabled(state.conn, source, body.enabled, body.terms_read)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(503, "Local source settings unavailable.") from None
        return registry()

    @router.post("/fetch", response_model=CurrentAffairsSourcesOut)
    def check_sources(body: LiveFetchIn) -> dict:
        if reason := state.ai_policy.network_blocked():
            raise HTTPException(503, policy.REASONS[reason])
        if not body.opt_in:
            raise HTTPException(422, "Consent required for this check.")
        if body.source_id is not None and body.source_id not in sources:
            raise HTTPException(404, "unknown current-affairs source")
        try:
            live.check_now(body.source_id)
        except fetcher.Busy as exc:
            raise HTTPException(409, str(exc)) from None
        except sqlite3.Error:
            raise HTTPException(503, "Local source settings unavailable.") from None
        return registry()

    @router.post(
        "/import/{source_id}",
        response_model=CurrentAffairsImportOut,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {
                    "application/xml": {"schema": {"type": "string"}},
                    "application/json": {
                        "schema": {
                            "type": "object",
                            "properties": {"xml": {"type": "string"}},
                            "required": ["xml"],
                            "additionalProperties": False,
                        }
                    },
                },
            }
        },
    )
    async def import_snapshot(source_id: str, request: Request) -> dict:
        source = sources.get(source_id)
        if source is None:
            raise HTTPException(404, "unknown current-affairs source")
        if source.role == "notices":
            raise HTTPException(422, "UPSC notices are not a headline feed.")
        if source.link_only:
            raise HTTPException(422, f"{source.name} is a link only: its terms do not allow saving its feed.")
        payload = await _snapshot(request)
        try:
            entries, skipped = parse_snapshot(payload, source)
        except FeedError as ex:
            raise HTTPException(422, str(ex)) from ex
        with state.lock:
            inserted = save_entries(state.conn, source_id, entries)
        return {"inserted": inserted, "duplicates": len(entries) - inserted, "skipped": skipped}

    @router.get("/digest", response_model=CurrentAffairsDigestOut)
    def digest(day: date | None = None, limit: int = Query(50, ge=1, le=100)) -> dict:
        if day is not None and not 2 <= day.year <= 9998:
            raise HTTPException(422, "digest date is outside the supported range")
        with state.lock:
            return {"day": day, "items": list_entries(state.conn, sources, day, limit)}

    def checked_day(day: date | None) -> date | None:
        if day is not None and not 10 <= day.year <= 9990:
            raise HTTPException(422, "digest date is outside the supported range")
        return day

    @router.get("/daily", response_model=daily.DailyDigestOut)
    def daily_digest(day: date | None = None) -> daily.DailyDigestOut:
        checked_day(day)
        with state.lock:
            return daily.build(state.conn, sources, day)

    @router.post("/daily/improve", response_model=daily.DailyDigestOut)
    def improve_daily_digest(body: DailyIn) -> daily.DailyDigestOut:
        checked_day(body.day)
        notice = digest_ai.improve(state, sources, body.day)
        with state.lock:
            return daily.build(state.conn, sources, body.day).model_copy(update={"notice": notice})

    @router.post("/daily/pasted", response_model=daily.DailyDigestOut)
    def paste_article(body: pasted.PastedIn) -> daily.DailyDigestOut:
        checked_day(body.day)
        try:
            notice = pasted.make(state, sources, body)
        except pasted.PastedError as exc:
            raise HTTPException(exc.status, str(exc)) from None
        with state.lock:
            return daily.build(state.conn, sources, body.day).model_copy(update={"notice": notice})

    @router.delete("/daily/pasted/{day}/{story_id}", response_model=daily.DailyDigestOut)
    def remove_pasted(day: date, story_id: str) -> daily.DailyDigestOut:
        checked_day(day)
        with state.lock:
            pasted.remove(state.conn, day, story_id)
            return daily.build(state.conn, sources, day)

    def quiz_action(action: Callable[[], T]) -> T:
        try:
            return action()
        except daily_quiz.QuizError as exc:
            raise HTTPException(exc.status, str(exc)) from None

    @router.get("/daily/quiz", response_model=daily_quiz.DailyQuizOut | None)
    def daily_quiz_of(day: date) -> daily_quiz.DailyQuizOut | None:
        checked_day(day)
        with state.lock:
            return daily_quiz.read(state.conn, day)

    @router.post("/daily/quiz", response_model=daily_quiz.DailyQuizOut)
    def start_daily_quiz(body: daily_quiz.QuizStart) -> daily_quiz.DailyQuizOut:
        checked_day(body.day)
        return quiz_action(lambda: daily_quiz.start(state, sources, body))

    @router.post("/daily/quiz/answers", response_model=daily_quiz.DailyQuizOut)
    def answer_daily_quiz(body: daily_quiz.QuizAnswers) -> daily_quiz.DailyQuizOut:
        with state.lock:
            return quiz_action(lambda: daily_quiz.answer(state.conn, body))

    @router.post("/edition/preview", response_model=edition.EditionPreviewOut)
    def preview_edition(body: edition.EditionRef) -> edition.EditionPreviewOut:
        try:
            with state.lock, authority_write(state.conn):
                return edition.preview(state.conn, sources, body, available=state.ontology_available)
        except edition.OntologyIntegrityConflict as exc:
            state.invalidate_ontology()
            raise HTTPException(409, str(exc)) from exc
        except edition.EditionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except (sqlite3.Error, RuntimeError) as exc:
            if state.conn.in_transaction:
                state.invalidate_ontology()
            raise HTTPException(503, "Edition preview unavailable; try again.") from exc

    @router.post("/edition/confirm", response_model=edition.EditionStatus)
    def confirm_edition(body: edition.EditionConfirmIn) -> edition.EditionStatus:
        try:
            with state.lock, authority_write(state.conn):
                return edition.confirm(state.conn, sources, body, available=state.ontology_available)
        except edition.OntologyIntegrityConflict as exc:
            state.invalidate_ontology()
            raise HTTPException(409, str(exc)) from exc
        except edition.EditionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (sqlite3.Error, RuntimeError) as exc:
            if state.conn.in_transaction:
                state.invalidate_ontology()
            raise HTTPException(503, "Edition confirmation unavailable; try again.") from exc

    @router.post("/edition/revoke", response_model=edition.EditionStatus)
    def revoke_edition(body: edition.EditionRevokeIn) -> edition.EditionStatus:
        try:
            with state.lock, authority_write(state.conn):
                return edition.revoke(state.conn, sources, body)
        except edition.EditionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        except (sqlite3.Error, RuntimeError) as exc:
            if state.conn.in_transaction:
                state.invalidate_ontology()
            raise HTTPException(503, "Edition revocation unavailable; try again.") from exc

    prompt_broker = state.ca_prompt_broker

    def run_mains_prompt(body: mains_prompt.Input | mains_prompt.Save, *, save: bool):
        try:
            with state.lock:
                with authority_write(state.conn):
                    roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                    if save:
                        result = prompt_broker.save(state.conn, sources, body, roster=roster)
                    else:
                        return prompt_broker.issue(
                            state.conn, mains_prompt.preview(state.conn, sources, body, roster=roster)
                        )
                prompt_broker.committed(body, result)
                return result
        except source_reference.RosterIntegrityConflict as exc:
            state.invalidate_ontology()
            raise HTTPException(
                409,
                "Loaded ontology changed; reload and review again.",
                headers={"Cache-Control": "no-store"},
            ) from exc
        except (edition.EditionConflict, practice.PracticeConflict) as exc:
            raise HTTPException(409, str(exc), headers={"Cache-Control": "no-store"}) from exc
        except (ValueError, KeyError) as exc:
            raise HTTPException(
                422,
                "Review and confirm the exact private practice prompt.",
                headers={"Cache-Control": "no-store"},
            ) from exc
        except (sqlite3.Error, RuntimeError) as exc:
            with state.lock:
                prompt_broker.clear()
                if state.conn.in_transaction:
                    state.invalidate_ontology()
            raise HTTPException(
                503,
                "CA practice prompt unavailable; reopen and review again.",
                headers={"Cache-Control": "no-store"},
            ) from exc

    @router.post(
        "/mains-prompt/preview",
        response_model=mains_prompt.Preview,
        openapi_extra=_closed_request_schema(mains_prompt.Input),
    )
    async def preview_mains_prompt(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, mains_prompt.Input, max_bytes=32 * 1024, error="Invalid CA practice prompt request."
        )
        return await run_in_threadpool(run_mains_prompt, body, save=False)

    @router.post(
        "/mains-prompt/save",
        response_model=question_bank.MainsQuestionOut,
        status_code=201,
        openapi_extra=_closed_request_schema(mains_prompt.Save),
    )
    async def save_mains_prompt(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, mains_prompt.Save, max_bytes=32 * 1024, error="Invalid CA practice prompt request."
        )
        return await run_in_threadpool(run_mains_prompt, body, save=True)

    def run_saved_sources(question_id: int, body: mains_prompt.SourceRequest):
        try:
            with state.lock, authority_write(state.conn):
                roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                return mains_prompt.recheck_saved(state.conn, sources, question_id, body, roster=roster)
        except source_reference.RosterIntegrityConflict:
            state.invalidate_ontology()
            return mains_prompt.SavedSources(
                question_id=question_id, revision=body.revision, status="pending"
            )
        except (sqlite3.Error, RuntimeError) as exc:
            if state.conn.in_transaction:
                state.invalidate_ontology()
            raise HTTPException(
                503,
                "Saved sources unavailable; reopen and review again.",
                headers={"Cache-Control": "no-store"},
            ) from exc

    @router.post(
        "/mains-prompt/{question_id}/sources",
        response_model=mains_prompt.SavedSources,
        openapi_extra=_closed_request_schema(mains_prompt.SourceRequest),
    )
    async def saved_mains_sources(question_id: int, request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        if not 0 < question_id <= 2**63 - 1:
            raise HTTPException(422, "Invalid saved question ID.", headers={"Cache-Control": "no-store"})
        body = await _streamed_body(
            request, mains_prompt.SourceRequest, max_bytes=1024, error="Invalid saved source review request."
        )
        return await run_in_threadpool(run_saved_sources, question_id, body)

    @router.get("/study-brief", response_model=brief.StudyBriefOut)
    def daily_study_brief(
        day: date,
        page: int = Query(1, ge=1, le=2**31 - 1),
        limit: int = Query(30, ge=1, le=50),
    ) -> brief.StudyBriefOut:
        if not 2 <= day.year <= 9998:
            raise HTTPException(422, "date is outside the supported range")
        with state.lock:
            try:
                return brief.study_brief(
                    state.conn,
                    sources,
                    day,
                    page,
                    limit,
                    available=state.ontology_available,
                    invalidate_roster=state.invalidate_ontology,
                )
            except (sqlite3.Error, RuntimeError) as exc:
                state.invalidate_ontology()
                raise HTTPException(503, "Study brief unavailable; reload the local engine.") from exc

    @router.get("/practice-queue", response_model=PracticeQueueOut)
    def daily_practice_queue(
        day: date,
        page: int = Query(1, ge=1, le=2**31 - 1),
        limit: int = Query(50, ge=1, le=100),
    ) -> dict:
        if not 2 <= day.year <= 9998:
            raise HTTPException(422, "date is outside the supported range")
        with state.lock:
            return practice_queue(state.conn, sources, day, page, limit)

    @router.get("/syllabus-headlines", response_model=SyllabusHeadlinesOut)
    def linked_headlines(
        node_id: str = Query(min_length=1, max_length=160),
        page: int = Query(1, ge=1, le=2**31 - 1),
        limit: int = Query(50, ge=1, le=100),
    ) -> dict:
        try:
            with state.lock:
                return syllabus_headlines(state.conn, sources, node_id, page, limit)
        except KeyError as exc:
            raise HTTPException(404, "This syllabus node no longer exists.") from exc

    @router.get("/monthly", response_model=monthly.MonthlyOut)
    def monthly_review(
        month: str = Query(min_length=7, max_length=7),
        page: int = Query(1, ge=1, le=2**31 - 1),
        limit: int = Query(50, ge=1, le=100),
    ) -> monthly.MonthlyOut:
        try:
            with state.lock:
                return monthly.review(state.conn, sources, month, page, limit)
        except monthly.MonthError as exc:
            raise HTTPException(422, str(exc)) from exc
        except tracker.TrackerConflict as exc:
            raise HTTPException(409, str(exc)) from None

    @router.get("/monthly/compilation", response_model=monthly_compilation.CompilationOut)
    def compilation_preview(month: str = Query(min_length=7, max_length=7)):
        try:
            with state.lock, transaction(state.conn):
                current = monthly_compilation.snapshot(state.conn, sources, month, state.secrets.values)
                return compiler.preview(current)
        except monthly.MonthError as exc:
            raise HTTPException(422, str(exc)) from None
        except (monthly_compilation.CompilationConflict, tracker.TrackerConflict, VaultError, ValueError):
            raise HTTPException(409, "Complete month cannot be safely previewed. Use paged review.") from None
        except sqlite3.Error:
            raise HTTPException(503, "Local compilation unavailable.") from None

    @router.post("/monthly/compilation", status_code=201, response_model=monthly_compilation.SavedCompilation)
    def compilation_save(body: monthly_compilation.SaveCompilation):
        try:
            with state.lock, transaction(state.conn):
                current = monthly_compilation.snapshot(state.conn, sources, body.month, state.secrets.values)
                return compiler.save(current, body, state.secrets.values)
        except monthly.MonthError as exc:
            raise HTTPException(422, str(exc)) from None
        except (monthly_compilation.CompilationConflict, tracker.TrackerConflict, VaultError, ValueError):
            raise HTTPException(409, "Compilation or destination unsafe or stale. Preview again.") from None
        except sqlite3.Error:
            raise HTTPException(503, "Local compilation unavailable.") from None

    @router.post("/related", response_model=study_links.RelatedOut)
    def find_related(body: study_links.RelatedQuery) -> study_links.RelatedOut:
        try:
            with state.lock:
                return study_links.related(state.conn, sources, body)
        except KeyError as exc:
            raise HTTPException(404, "This headline is not in your saved digest.") from exc

    @router.post("/related/verify-passage", response_model=passage.PassageOut)
    def verify_passage(body: passage.PassageRequest) -> passage.PassageOut:
        with state.lock:
            before = passage.snapshot(state.conn, sources, body)
        if before is None:
            return passage.PassageOut(status="pending")
        signature = passage.fingerprint(before)
        if signature is None:
            return passage.PassageOut(status="pending")
        checked = passage.prove(before)
        with state.lock:
            unchanged = before == passage.snapshot(
                state.conn, sources, body
            ) and signature == passage.fingerprint(before)
        if checked is None or not unchanged:
            return passage.PassageOut(status="pending")
        return passage.PassageOut(status="verified", passage=checked)

    def edit_link(body: study_links.LinkEdit, *, remove: bool) -> study_links.RelatedOut:
        if not body.confirm:
            raise HTTPException(400, "Confirm the change to your local study links.")
        try:
            with state.lock:
                return study_links.update(
                    state.conn, sources, body, remove=remove, on_chunk_removed=tracker.invalidate_link
                )
        except KeyError as exc:
            raise HTTPException(404, "This saved headline or local study target no longer exists.") from exc
        except study_links.RelatedError as exc:
            raise HTTPException(422, str(exc)) from exc
        except tracker.TrackerConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except sqlite3.Error:
            raise HTTPException(503, "Local link update unavailable.") from None

    @router.put("/related/link", response_model=study_links.RelatedOut)
    def save_link(body: study_links.LinkEdit) -> study_links.RelatedOut:
        return edit_link(body, remove=False)

    @router.delete("/related/link", response_model=study_links.RelatedOut)
    def remove_link(body: study_links.LinkEdit) -> study_links.RelatedOut:
        return edit_link(body, remove=True)

    def perform_reading(action: Callable[[], T]) -> T:
        headers = {"Cache-Control": "no-store"}
        try:
            with state.lock:
                if state.conn.in_transaction:
                    raise HTTPException(503, "Local reading authority unavailable.", headers=headers)
                return action()
        except reading.ReadingConflict as exc:
            raise HTTPException(409, str(exc), headers=headers) from exc
        except reading.ReadingInputError as exc:
            raise HTTPException(422, str(exc), headers=headers) from exc
        except KeyError as exc:
            raise HTTPException(
                404, "This headline is not in your current reading window.", headers=headers
            ) from exc
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(503, "Local reading authority unavailable.", headers=headers) from None

    @router.get("/reading", response_model=reading.ReadingOut | None)
    def reading_window(response: Response) -> reading.ReadingOut | None:
        response.headers["Cache-Control"] = "no-store"
        return perform_reading(lambda: reading.current(state.conn, sources))

    @router.post("/reading", response_model=reading.ReadingOut, status_code=201)
    def start_reading(body: reading.ReadingStart, response: Response) -> reading.ReadingOut:
        response.headers["Cache-Control"] = "no-store"
        return perform_reading(lambda: reading.begin(state.conn, sources, body))

    @router.post("/reading/finish", response_model=reading.ReadingOut)
    def finish_reading(body: reading.ReadingExpected, response: Response) -> reading.ReadingOut:
        response.headers["Cache-Control"] = "no-store"
        return perform_reading(lambda: reading.finish(state.conn, sources, body))

    @router.put(
        "/reading/review",
        response_model=reading.ReadingOut,
        openapi_extra=_closed_request_schema(reading.ReadingReview),
    )
    async def mark_reading(request: Request, response: Response) -> reading.ReadingOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            reading.ReadingReview,
            max_bytes=64 * 1024,
            error="Invalid private reading review.",
        )
        return await run_in_threadpool(
            perform_reading,
            lambda: reading.mark(state.conn, sources, body, available=state.ontology_available),
        )

    @router.delete("/reading", status_code=204)
    def discard_reading(body: reading.ReadingDelete) -> Response:
        perform_reading(lambda: reading.discard(state.conn, body))
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    def perform_places(action: Callable[[], T]) -> T:
        try:
            with state.lock:
                return action()
        except places.PlaceConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except places.PlaceError as exc:
            raise HTTPException(400, str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(404, "Saved source or place pin no longer exists.") from exc

    @router.get("/places", response_model=places.PlacesOut)
    def get_places() -> places.PlacesOut:
        return perform_places(lambda: places.list_places(state.conn, sources))

    @router.post(
        "/places",
        response_model=places.PlaceView,
        status_code=201,
        dependencies=[Depends(_strict_place_json)],
    )
    def add_place(body: places.PlaceAdd) -> places.PlaceView:
        return perform_places(lambda: places.add(state.conn, sources, body))

    @router.delete("/places/{pin_id}", status_code=204)
    def remove_place(pin_id: str, body: places.PlaceRemove) -> Response:
        perform_places(lambda: places.remove(state.conn, pin_id, body))
        return Response(status_code=204)

    def perform_tracker(action: Callable[[], T]) -> T:
        try:
            with state.lock:
                if state.conn.in_transaction:
                    raise HTTPException(503, "Local tracker unavailable; reopen the local engine.")
                return action()
        except tracker.TrackerConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except tracker.TrackerError as exc:
            raise HTTPException(400, str(exc)) from exc
        except sqlite3.Error:
            raise HTTPException(503, "Local tracker unavailable.") from None
        except KeyError as exc:
            raise HTTPException(404, "This headline is not in your saved digest.") from exc

    @router.get("/tracker", response_model=tracker.TrackerOut)
    def current_tracker(category: tracker.Category | None = None) -> tracker.TrackerOut:
        return perform_tracker(lambda: tracker.list_tracker(state.conn, sources, category))

    @router.put("/tracker", response_model=tracker.TrackedHeadline)
    def save_tracker(body: tracker.TrackerEdit) -> tracker.TrackedHeadline:
        return perform_tracker(lambda: tracker.save(state.conn, sources, body))

    @router.delete("/tracker", status_code=204)
    def remove_tracker(body: tracker.TrackerDelete) -> Response:
        perform_tracker(lambda: tracker.remove(state.conn, sources, body))
        return Response(status_code=204)

    def tracker_read_snapshot(action):
        with state.lock:
            if state.conn.in_transaction:
                raise HTTPException(503, "Local tracker unavailable; reopen the local engine.")
            state.conn.execute("begin")
            try:
                return action()
            finally:
                state.conn.execute("rollback")

    @router.post("/tracker/passage/preview", response_model=tracker.SourcePreview)
    def tracker_passage_preview(body: passage.PassageRequest):
        return perform_tracker(
            lambda: tracker_read_snapshot(lambda: tracker.preview_passage(state.conn, sources, body))
        )

    @router.post("/tracker/structured/use", response_model=tracker.StructuredReview)
    def use_structured_tracker(body: tracker.StructuredUse):
        return perform_tracker(lambda: tracker_read_snapshot(lambda: tracker.use(state.conn, sources, body)))

    # Bill observations share the existing tracker and its evidence/consent authority.
    bill_authority_unavailable = False

    def bill_action(action: Callable[[], T], *, read: bool = False) -> T:
        nonlocal bill_authority_unavailable
        headers = {"Cache-Control": "no-store"}
        with state.lock:
            if state.conn.in_transaction:
                bill_authority_unavailable = True
            if bill_authority_unavailable:
                raise HTTPException(
                    503, "Local Bill tracker unavailable; reopen the engine.", headers=headers
                )
            try:
                return tracker_read_snapshot(action) if read else action()
            except tracker.TrackerConflict:
                raise HTTPException(
                    409, "Bill tracker or evidence changed; reopen and review.", headers=headers
                ) from None
            except (tracker.TrackerError, ValueError):
                raise HTTPException(
                    422, "Invalid owner Bill observation or confirmation.", headers=headers
                ) from None
            except KeyError:
                raise HTTPException(
                    404, "This headline is not in your saved digest.", headers=headers
                ) from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(503, "Local Bill tracker unavailable.", headers=headers) from None
            finally:
                if state.conn.in_transaction:
                    bill_authority_unavailable = True

    @router.get("/tracker/bill", response_model=tracker.BillSnapshot)
    def bill_snapshot(response: Response) -> tracker.BillSnapshot:
        response.headers["Cache-Control"] = "no-store"
        return bill_action(lambda: tracker.bills(state.conn, sources), read=True)

    @router.put(
        "/tracker/bill",
        response_model=tracker.BillSaved,
        openapi_extra=_closed_request_schema(tracker.BillEdit),
    )
    async def save_bill(request: Request, response: Response) -> tracker.BillSaved:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, tracker.BillEdit, max_bytes=32768, error="Invalid or oversized Bill observation."
        )
        return await run_in_threadpool(
            lambda: bill_action(lambda: tracker.save_bill(state.conn, sources, body))
        )

    @router.delete("/tracker/bill", status_code=204, openapi_extra=_closed_request_schema(tracker.BillDelete))
    async def delete_bill(request: Request) -> Response:
        body = await _streamed_body(
            request, tracker.BillDelete, max_bytes=16384, error="Invalid Bill removal."
        )
        await run_in_threadpool(lambda: bill_action(lambda: tracker.remove(state.conn, sources, body)))
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @router.get("/tracker/bill/suggestions", response_model=tracker.BillSuggestionsOut)
    def bill_suggestions(response: Response) -> tracker.BillSuggestionsOut:
        response.headers["Cache-Control"] = "no-store"
        return bill_action(lambda: tracker.bill_suggestions(state.conn, sources), read=True)

    @router.post("/tracker/bill/suggestions/{suggestion_id}", response_model=tracker.BillSuggestionsOut)
    def decide_bill_suggestion(
        suggestion_id: str, body: tracker.SuggestionDecision, response: Response
    ) -> tracker.BillSuggestionsOut:
        response.headers["Cache-Control"] = "no-store"
        return bill_action(lambda: tracker.decide_suggestion(state.conn, sources, suggestion_id, body))

    @router.post(
        "/tracker/bill/use",
        response_model=tracker.BillReview,
        openapi_extra=_closed_request_schema(tracker.StructuredUse),
    )
    async def use_bill(request: Request, response: Response) -> tracker.BillReview:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, tracker.StructuredUse, max_bytes=16384, error="Invalid Bill source review."
        )
        return await run_in_threadpool(
            lambda: bill_action(lambda: tracker.use_bill(state.conn, sources, body), read=True)
        )

    def prepare_revision(
        ref: study_links.HeadlineRef,
        *,
        expected_receipt: str | None = None,
    ) -> tuple[revision.RevisionPromptOut, list[dict]]:
        with state.lock:
            before = revision.snapshot(state.conn, sources, ref)
        prompt, proof = revision.prepare(before, expected_receipt=expected_receipt)
        with state.lock:
            try:
                unchanged = before == revision.snapshot(state.conn, sources, ref)
            except KeyError:
                unchanged = False
        if not unchanged:
            return revision.RevisionPromptOut(
                status="pending", pending_reason="source_changed_or_missing"
            ), []
        return prompt, proof

    @router.post("/revision", response_model=revision.RevisionPromptOut)
    def start_revision(body: study_links.HeadlineRef) -> revision.RevisionPromptOut:
        try:
            return prepare_revision(body)[0]
        except KeyError as exc:
            raise HTTPException(404, "This headline is not in your saved digest.") from exc

    @router.post("/revision/repeat", response_model=revision.RevisionPromptOut)
    def repeat_revision(body: revision.RevisionRepeat) -> revision.RevisionPromptOut:
        try:
            return prepare_revision(body, expected_receipt=body.receipt)[0]
        except KeyError:
            return revision.RevisionPromptOut(status="pending", pending_reason="source_changed_or_missing")

    @router.post("/revision/check", response_model=revision.RevisionCheckOut)
    def check_revision(body: revision.RevisionCheck) -> revision.RevisionCheckOut:
        try:
            prompt, proof = prepare_revision(body, expected_receipt=body.receipt)
            return revision.check(prompt, proof, body)
        except KeyError:
            return revision.RevisionCheckOut(status="pending", pending_reason="source_changed_or_missing")
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    mixed_nonce = token_hex(32)
    mixed_unavailable = False
    mixed_headers = {"Cache-Control": "no-store"}

    def run_mixed(body: mixed_revision.MixedIn, *, checking: bool = False):
        nonlocal mixed_unavailable
        try:
            with state.lock:
                if mixed_unavailable or state.conn.in_transaction:
                    mixed_unavailable = True
                    raise RuntimeError
                try:
                    # A read snapshot binds exact links, day, metadata and bytes.
                    # No practice receipt is returned if closing it fails.
                    with authority_write(state.conn):
                        current = mixed_revision.snapshot(state.conn, sources, body, mixed_nonce)
                        prompt, proofs = mixed_revision.prepare(
                            current, expected_receipt=body.receipt if checking else None
                        )
                        if checking:
                            return mixed_revision.check(prompt, proofs, body)
                        return prompt
                finally:
                    if state.conn.in_transaction:
                        mixed_unavailable = True
                        raise RuntimeError
        except (mixed_revision.Conflict, KeyError):
            if checking:
                return mixed_revision.MixedResult(
                    status="pending", pending_reason="source_changed_or_missing"
                )
            return mixed_revision.pending()
        except ValueError:
            raise HTTPException(
                422,
                "Choose distinct saved headlines on the selected IST day and complete answers.",
                headers=mixed_headers,
            ) from None
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(
                503, "Local mixed revision unavailable; reopen.", headers=mixed_headers
            ) from None

    @router.post(
        "/revision/mixed",
        response_model=mixed_revision.MixedPrompt,
        openapi_extra=_closed_request_schema(mixed_revision.MixedIn),
    )
    async def mixed_start(request: Request, response: Response):
        response.headers.update(mixed_headers)
        body = await _streamed_body(
            request, mixed_revision.MixedIn, max_bytes=32768, error="Invalid bounded mixed revision request."
        )
        return await run_in_threadpool(lambda: run_mixed(body))

    @router.post(
        "/revision/mixed/check",
        response_model=mixed_revision.MixedResult,
        openapi_extra=_closed_request_schema(mixed_revision.MixedCheck),
    )
    async def mixed_check(request: Request, response: Response):
        response.headers.update(mixed_headers)
        body = await _streamed_body(
            request,
            mixed_revision.MixedCheck,
            max_bytes=32768,
            error="Invalid bounded mixed revision answers.",
        )
        return await run_in_threadpool(lambda: run_mixed(body, checking=True))

    return router
