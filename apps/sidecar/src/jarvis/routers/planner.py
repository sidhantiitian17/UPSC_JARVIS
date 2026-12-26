from __future__ import annotations

import asyncio
import json
import math
import sqlite3
from contextlib import contextmanager
from datetime import UTC, date, datetime
from typing import Annotated, Literal, TypeVar

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import AwareDatetime, BaseModel, BeforeValidator, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.db.migrate import transaction
from jarvis.planner import (
    backward_plan,
    catch_up,
    completion_range,
    day_clock,
    intention,
    last_sixty,
    long_range,
    mock_calendar,
    multiday,
    next_study,
    start_delay,
    topic_day,
    topic_recovery,
)
from jarvis.planner.catch_up import CatchUpOut
from jarvis.planner.service import (
    StaleClock,
    UnknownSubject,
    build_horizon,
    commit_plan,
    planner_status,
    preview_plan,
    recovery_preview,
    yesterday_status,
)
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import authority_write, checked_roster


def _free_hours(value: object) -> object:
    # A sentinel string fails float parsing with a JSON-safe error input: raising here, or
    # letting NaN reach the validator, puts NaN in FastAPI's 422 body and encoding it 500s.
    if isinstance(value, bool) or isinstance(value, str):
        return "not-a-number"
    if isinstance(value, float) and not math.isfinite(value):
        return "not-a-number"
    return value


# NaN/Infinity must be a 422, not a 500 from int(free_hours * 60); bool/str are not hours.
FreeHours = Annotated[
    float, BeforeValidator(_free_hours), Field(ge=1, le=16, allow_inf_nan=False)
]


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    free_hours: FreeHours
    weak_subject: str | None = Field(default=None, min_length=1, max_length=128)


class Block(BaseModel):
    kind: str
    subject_id: str | None
    subject: str | None
    minutes: int
    reason: str
    starts: str | None = None
    ends: str | None = None
    node_id: str | None = None
    topic: str | None = None


class PlanOut(BaseModel):
    free_minutes: int
    planned_minutes: int
    blocks: list[Block]
    catch_up: bool
    notes: list[str]
    mode: Literal["normal", "last_60"] = "normal"


class DailyPreview(PlanOut):
    preview_date: date
    preview_digest: str
    clock_from: datetime


class CommitIn(PlanIn):
    model_config = ConfigDict(extra="forbid")
    preview_date: date
    preview_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    clock_from: AwareDatetime | None = None


class Committed(BaseModel):
    source: Literal["daily", "topic_calendar"] = "daily"
    free_minutes: int
    study_minutes: int
    blocks: list[Block]


class Yesterday(BaseModel):
    committed_minutes: int
    verified_minutes: int
    missed: bool


class StatusOut(BaseModel):
    committed_today: Committed | None
    yesterday: Yesterday | None
    catch_up_due: bool
    catch_up: CatchUpOut | None = None
    last_60: last_sixty.LastSixtyOut | None = None
    subjects: list[intention.SubjectOut] | None = None


class RecoveryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    remaining_minutes: int = Field(strict=True, ge=0, le=960)


class RecoveryOut(BaseModel):
    yesterday_date: date
    committed_minutes: int | None
    verified_minutes: int
    deficit_minutes: int | None
    allocated_recovery_minutes: int
    unallocated_deficit_minutes: int | None
    ordinary: PlanOut
    recovery: PlanOut | None


class HorizonIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exam_date: date
    weekdays: list[Annotated[int, Field(strict=True, ge=1, le=7)]] = Field(min_length=1, max_length=7)
    free_hours: FreeHours


class HorizonCoverage(BaseModel):
    id: str
    title: str
    target_pages: int | None
    percent: int | None
    verified_pages: float


class HorizonOut(BaseModel):
    as_of: date
    exam_date: date
    calendar_days: int
    last_60_starts: date
    in_last_60: bool
    earlier_available_days: int
    final_60_available_days: int
    capacity_minutes: int
    due_cards: int
    review_remaining_today: int
    coverage: list[HorizonCoverage]
    today_preview: PlanOut | None


def current_time() -> datetime:
    return datetime.now(UTC)


@contextmanager
def planner_access(state: AppState):
    """Route boundary only: never inspect capacity in an unresolved transaction."""
    with state.lock:
        if not state.planner_snapshot_available():
            raise HTTPException(503, "Local planner transaction unresolved; reopen the local engine.")
        try:
            yield
        finally:
            if state.conn.in_transaction:
                # An authorized route has finished without closing its transaction.
                # Even if an unrelated operation later clears it, do not revive
                # capacity authority on this connection.
                state.planner_authority_unavailable = True


_RecoveryBody = TypeVar("_RecoveryBody", bound=BaseModel)
_RECOVERY_HEADERS = {"Cache-Control": "no-store"}


def _recovery_schema(model: type[BaseModel]) -> dict:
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


def _recovery_unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate field")
        result[key] = value
    return result


def _recovery_noninteger(_value):
    # Every numeric field in this closed contract is a strict integer.
    raise ValueError("noninteger field")


def _recovery_depth(value, depth=0):
    if depth > 8:
        raise ValueError("nested body")
    if isinstance(value, dict):
        for part in value.values():
            _recovery_depth(part, depth + 1)
    elif isinstance(value, list):
        for part in value:
            _recovery_depth(part, depth + 1)


async def _recovery_body(request: Request, model: type[_RecoveryBody]) -> _RecoveryBody:
    body = bytearray()
    try:
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            raise ValueError("content type")
        async with asyncio.timeout(5):
            async for part in request.stream():
                if len(body) + len(part) > 65536:
                    raise ValueError("body too large")
                body.extend(part)
        value = json.loads(
            body.decode("utf-8", errors="strict"),
            object_pairs_hook=_recovery_unique,
            parse_constant=_recovery_noninteger,
            parse_float=_recovery_noninteger,
        )
        _recovery_depth(value)
        return model.model_validate(value)
    except (ValueError, TypeError, RecursionError, TimeoutError, ClientDisconnect):
        raise HTTPException(
            422, "Malformed or oversized topic recovery request.", headers=_RECOVERY_HEADERS
        ) from None


@contextmanager
def _recovery_access(state: AppState, response: Response):
    response.headers.update(_RECOVERY_HEADERS)
    try:
        with planner_access(state):
            yield
    except HTTPException as exc:
        raise HTTPException(exc.status_code, exc.detail, headers=_RECOVERY_HEADERS) from None
    except (sqlite3.Error, RuntimeError):
        raise HTTPException(503, "Local topic recovery unavailable.", headers=_RECOVERY_HEADERS) from None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/planner", tags=["planner"])

    def _next_study_roster():  # noqa: ANN202
        # Drift needs the checked roster; without it that one signal reports
        # not-enough-data and the other signals still answer.
        try:
            return checked_roster(state.conn, available=state.ontology_available)
        except sqlite3.Error:
            return None

    @router.get("/next-study", response_model=next_study.NextStudyOut)
    def get_next_study() -> next_study.NextStudyOut:
        with planner_access(state):
            state.conn.execute("begin")
            try:
                return next_study.snapshot(state.conn, current_time(), roster=_next_study_roster())
            finally:
                state.conn.execute("rollback")

    @router.post("/next-study/approve", response_model=next_study.NextStudyOut)
    def approve_next_study(body: next_study.ApproveIn) -> next_study.NextStudyOut:
        try:
            with planner_access(state), transaction(state.conn):
                return next_study.approve(
                    state.conn, body, current_time(), roster=_next_study_roster()
                )
        except next_study.Conflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.get("/intention", response_model=intention.IntentionSnapshot)
    def get_intention() -> intention.IntentionSnapshot:
        try:
            with planner_access(state):
                return intention.snapshot(state.conn, current_time())
        except intention.IntentionConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.put("/intention", response_model=intention.IntentionSnapshot)
    def put_intention(body: intention.SaveIntention) -> intention.IntentionSnapshot:
        try:
            with planner_access(state), transaction(state.conn):
                return intention.save(state.conn, body, current_time())
        except intention.IntentionConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/intention/clear", response_model=intention.IntentionSnapshot)
    def clear_intention(body: intention.ClearIntention) -> intention.IntentionSnapshot:
        try:
            with planner_access(state), transaction(state.conn):
                return intention.clear(state.conn, body, current_time())
        except intention.IntentionConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/recovery", response_model=RecoveryOut)
    def recovery(body: RecoveryIn) -> dict:
        with planner_access(state):
            return recovery_preview(state.conn, body.remaining_minutes, current_time())

    @router.post("/multiday-recovery", response_model=multiday.RecoveryDraft)
    def multiday_recovery(body: multiday.RecoveryRequest) -> multiday.RecoveryDraft:
        try:
            with planner_access(state):
                # Bind a consistent read snapshot without persisting any plan or evidence.
                state.conn.execute("begin")
                try:
                    return multiday.preview(state.conn, body, current_time())
                finally:
                    state.conn.execute("rollback")
        except (mock_calendar.Conflict, topic_day.Conflict) as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.get("/long-range/eligible", response_model=long_range.Eligible)
    def long_range_eligible() -> long_range.Eligible:
        with planner_access(state):
            try:
                state.conn.execute("begin")
                try:
                    return long_range.eligible(state.conn, available=state.ontology_available)
                finally:
                    state.conn.execute("rollback")
            except long_range.OntologyIntegrityConflict:
                # Retirement is the only permitted write; healthy previews are read-only.
                state.invalidate_ontology()
                raise HTTPException(
                    409, "Current syllabus roster integrity failed; reload before planning."
                ) from None
            except (long_range.Conflict, sqlite3.Error):
                raise HTTPException(
                    409, "Current syllabus roster unavailable; reload before planning."
                ) from None

    @router.post("/long-range", response_model=long_range.Draft)
    def long_range_draft(body: long_range.LongRangeRequest) -> long_range.Draft:
        with planner_access(state):
            try:
                state.conn.execute("begin")
                try:
                    return long_range.preview(
                        state.conn, body, current_time(), available=state.ontology_available
                    )
                finally:
                    state.conn.execute("rollback")
            except long_range.OntologyIntegrityConflict:
                state.invalidate_ontology()
                raise HTTPException(
                    409, "Current syllabus roster integrity failed; reload before planning."
                ) from None
            except (long_range.Conflict, topic_day.Conflict, mock_calendar.Conflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(409, "Local planning evidence unavailable.") from None
            except (ValueError, OverflowError) as exc:
                raise HTTPException(422, str(exc)) from None

    @router.post("/completion-range", response_model=completion_range.CompletionRange)
    def completion_range_draft(
        body: completion_range.CompletionRangeRequest,
    ) -> completion_range.CompletionRange:
        with planner_access(state):
            try:
                state.conn.execute("begin")
                try:
                    return completion_range.preview(
                        state.conn, body, current_time(), available=state.ontology_available
                    )
                finally:
                    state.conn.execute("rollback")
            except long_range.OntologyIntegrityConflict:
                state.invalidate_ontology()
                raise HTTPException(
                    409, "Current syllabus roster integrity failed; reload before planning."
                ) from None
            except (long_range.Conflict, topic_day.Conflict, mock_calendar.Conflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(409, "Local planning evidence unavailable.") from None
            except (ValueError, OverflowError) as exc:
                raise HTTPException(422, str(exc)) from None

    @router.post("/horizon", response_model=HorizonOut)
    def horizon(body: HorizonIn) -> dict:
        try:
            with planner_access(state):
                return build_horizon(state.conn, body.exam_date, body.weekdays, body.free_hours)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/topic-day", response_model=topic_day.TopicDayOut)
    def topic_preview(body: topic_day.TopicDayIn) -> dict:
        with planner_access(state):
            try:
                state.conn.execute("begin")
                try:
                    roster = topic_day.current_roster(state.conn, available=state.ontology_available)
                    return topic_day.preview(state.conn, body, current_time(), roster=roster)
                finally:
                    state.conn.execute("rollback")
            except topic_day.OntologyIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from None
            except (mock_calendar.Conflict, topic_day.Conflict) as exc:
                raise HTTPException(409, detail=str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local planning evidence unavailable.") from None
            except ValueError as exc:
                raise HTTPException(422, detail=str(exc)) from None

    @router.get("/topic-schedule", response_model=topic_day.TopicScheduleView)
    def topic_schedule(day: date) -> topic_day.TopicScheduleView:
        with planner_access(state):
            try:
                state.conn.execute("begin")
                try:
                    roster = (
                        topic_day.current_roster(state.conn, available=True)
                        if state.ontology_available
                        else None
                    )
                    return topic_day.schedule_view(state.conn, day, roster=roster)
                finally:
                    state.conn.execute("rollback")
            except topic_day.OntologyIntegrityConflict:
                # Preserve the historical reservation even while authority is retired.
                state.invalidate_ontology()
                try:
                    return topic_day.schedule_view(state.conn, day)
                except topic_day.Conflict as exc:
                    raise HTTPException(409, detail=str(exc)) from None
            except topic_day.Conflict as exc:
                raise HTTPException(409, detail=str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local planning evidence unavailable.") from None

    @router.post("/topic-schedule/confirm", response_model=topic_day.TopicScheduleView)
    def confirm_topic_day(body: topic_day.ConfirmTopicDay) -> topic_day.TopicScheduleView:
        with planner_access(state):
            try:
                with authority_write(state.conn):
                    roster = topic_day.current_roster(state.conn, available=state.ontology_available)
                    return topic_day.confirm(state.conn, body, current_time(), roster=roster)
            except topic_day.OntologyIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from None
            except (mock_calendar.Conflict, topic_day.Conflict) as exc:
                raise HTTPException(409, detail=str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local planner write unavailable; retry after recovery.") from None
            except ValueError as exc:
                raise HTTPException(422, detail=str(exc)) from None

    @router.post("/topic-schedule/clear", response_model=topic_day.TopicScheduleView)
    def clear_topic_day(body: topic_day.ClearTopicDay) -> topic_day.TopicScheduleView:
        try:
            with planner_access(state), authority_write(state.conn):
                return topic_day.clear(state.conn, body)
        except topic_day.Conflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except sqlite3.Error:
            raise HTTPException(503, "Local planner write unavailable; retry after recovery.") from None
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.get("/topic-recovery/eligible", response_model=topic_recovery.Eligible)
    def recovery_eligible(response: Response) -> topic_recovery.Eligible:
        with _recovery_access(state, response):
            try:
                state.conn.execute("begin")
                try:
                    roster = (
                        topic_day.current_roster(state.conn, available=True)
                        if state.ontology_available
                        else None
                    )
                    return topic_recovery.eligible(state.conn, current_time(), roster=roster)
                finally:
                    state.conn.execute("rollback")
            except topic_day.OntologyIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from None
            except topic_day.Conflict as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local topic recovery unavailable.") from None

    @router.post(
        "/topic-recovery/preview",
        response_model=topic_recovery.RecoveryPreview,
        openapi_extra=_recovery_schema(topic_recovery.RecoveryIn),
    )
    async def topic_recovery_preview(request: Request, response: Response) -> topic_recovery.RecoveryPreview:
        body = await _recovery_body(request, topic_recovery.RecoveryIn)
        return await run_in_threadpool(run_recovery_preview, body, response)

    def run_recovery_preview(
        body: topic_recovery.RecoveryIn, response: Response
    ) -> topic_recovery.RecoveryPreview:
        with _recovery_access(state, response):
            try:
                state.conn.execute("begin")
                try:
                    roster = topic_day.current_roster(state.conn, available=state.ontology_available)
                    return topic_recovery.preview(state.conn, body, current_time(), roster=roster)
                finally:
                    state.conn.execute("rollback")
            except topic_day.OntologyIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from None
            except (topic_day.Conflict, mock_calendar.Conflict, long_range.Conflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local topic recovery unavailable.") from None
            except (ValueError, OverflowError):
                raise HTTPException(422, "Invalid topic recovery request.") from None

    @router.post(
        "/topic-recovery/confirm",
        response_model=topic_recovery.TopicRecoveryCommitted,
        openapi_extra=_recovery_schema(topic_recovery.ConfirmRecovery),
    )
    async def confirm_topic_recovery(
        request: Request, response: Response
    ) -> topic_recovery.TopicRecoveryCommitted:
        body = await _recovery_body(request, topic_recovery.ConfirmRecovery)
        return await run_in_threadpool(run_recovery_confirm, body, response)

    def run_recovery_confirm(
        body: topic_recovery.ConfirmRecovery, response: Response
    ) -> topic_recovery.TopicRecoveryCommitted:
        with _recovery_access(state, response):
            try:
                with authority_write(state.conn):
                    roster = topic_day.current_roster(state.conn, available=state.ontology_available)
                    return topic_recovery.confirm(state.conn, body, current_time(), roster=roster)
            except topic_day.OntologyIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from None
            except (topic_day.Conflict, mock_calendar.Conflict, long_range.Conflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local topic recovery unavailable.") from None
            except (ValueError, OverflowError):
                raise HTTPException(422, "Invalid topic recovery request.") from None

    @router.post(
        "/topic-recovery/withdraw",
        response_model=topic_recovery.Withdrawn,
        openapi_extra=_recovery_schema(topic_recovery.WithdrawRecovery),
    )
    async def withdraw_topic_recovery(request: Request, response: Response) -> topic_recovery.Withdrawn:
        body = await _recovery_body(request, topic_recovery.WithdrawRecovery)
        return await run_in_threadpool(run_recovery_withdraw, body, response)

    def run_recovery_withdraw(
        body: topic_recovery.WithdrawRecovery, response: Response
    ) -> topic_recovery.Withdrawn:
        with _recovery_access(state, response):
            try:
                with authority_write(state.conn):
                    return topic_recovery.withdraw(state.conn, body, current_time())
            except topic_day.Conflict as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local topic recovery unavailable.") from None
            except (ValueError, OverflowError):
                raise HTTPException(422, "Invalid topic recovery request.") from None

    @router.post("/plan", response_model=DailyPreview)
    def plan(body: PlanIn) -> dict:
        with planner_access(state):
            try:
                return preview_plan(
                    state.conn, body.free_hours, current_time(), weak_subject=body.weak_subject
                )
            except UnknownSubject as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/commit", response_model=Committed)
    def commit(body: CommitIn) -> dict:
        with planner_access(state), transaction(state.conn):
            now = current_time()
            try:
                if topic_day.has_schedule(state.conn, now.astimezone().date()):
                    raise topic_day.Conflict(
                        "A confirmed topic schedule exists today; remove it explicitly first."
                    )
            except topic_day.Conflict as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            try:
                preview = preview_plan(state.conn, body.free_hours, now, body.clock_from, body.weak_subject)
            except (StaleClock, UnknownSubject) as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            if (preview["preview_date"], preview["preview_digest"]) != (
                body.preview_date.isoformat(),
                body.preview_digest,
            ):
                raise HTTPException(
                    status_code=409, detail="The plan changed. Preview it again before committing."
                )
            return commit_plan(state.conn, preview, now)

    @router.get("/status", response_model=StatusOut)
    def status() -> dict:
        with planner_access(state):
            return planner_status(state.conn, current_time())

    @router.get("/windows", response_model=day_clock.Windows)
    def get_windows() -> day_clock.Windows:
        with planner_access(state):
            return day_clock.load(state.conn)

    @router.put("/windows", response_model=day_clock.Windows)
    def put_windows(body: day_clock.Windows) -> day_clock.Windows:
        with planner_access(state), transaction(state.conn):
            return day_clock.save(state.conn, body)

    @router.put("/last-60", response_model=last_sixty.LastSixtyOut)
    def put_last_60(body: last_sixty.OverrideIn) -> last_sixty.LastSixtyOut:
        try:
            with planner_access(state), transaction(state.conn):
                return last_sixty.override(state.conn, body, last_sixty.ist_today(current_time()))
        except last_sixty.Conflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    def run_catch_up(step) -> catch_up.CatchUpOut:  # noqa: ANN001
        try:
            with planner_access(state), transaction(state.conn):
                now = current_time()
                yesterday = yesterday_status(state.conn, now)
                return step(state.conn, now, missed=bool(yesterday and yesterday["missed"]))
        except catch_up.NotDue as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/catch-up/start", response_model=CatchUpOut)
    def start_catch_up() -> catch_up.CatchUpOut:
        return run_catch_up(catch_up.start)

    @router.post("/catch-up/check", response_model=CatchUpOut)
    def check_catch_up() -> catch_up.CatchUpOut:
        return run_catch_up(catch_up.check)

    @contextmanager
    def backward_errors():
        try:
            yield
        except long_range.OntologyIntegrityConflict:
            state.invalidate_ontology()
            raise HTTPException(
                409, "Current syllabus roster integrity failed; reload before planning."
            ) from None
        except (long_range.Conflict, topic_day.Conflict, mock_calendar.Conflict) as exc:
            raise HTTPException(409, str(exc)) from None
        except sqlite3.Error:
            raise HTTPException(503, "Local planner evidence unavailable; retry after recovery.") from None
        except (ValueError, OverflowError) as exc:
            raise HTTPException(422, str(exc)) from None

    @router.get("/backward-plan", response_model=backward_plan.BackwardPlanView)
    def get_backward_plan() -> backward_plan.BackwardPlanView:
        with planner_access(state), backward_errors():
            return backward_plan.view(state.conn, current_time().astimezone().date())

    @router.get("/backward-plan/estimates", response_model=backward_plan.Estimates)
    def backward_estimates() -> backward_plan.Estimates:
        with planner_access(state), backward_errors():
            state.conn.execute("begin")
            try:
                return backward_plan.estimates(state.conn, current_time(), available=state.ontology_available)
            finally:
                state.conn.execute("rollback")

    @router.post("/backward-plan/save", response_model=backward_plan.BackwardPlanView)
    def save_backward_plan(body: backward_plan.SaveBackwardPlan) -> backward_plan.BackwardPlanView:
        with planner_access(state), backward_errors(), authority_write(state.conn):
            return backward_plan.save(state.conn, body, current_time(), available=state.ontology_available)

    @router.post("/backward-plan/withdraw", response_model=backward_plan.BackwardPlanView)
    def withdraw_backward_plan(body: backward_plan.WithdrawBackwardPlan) -> backward_plan.BackwardPlanView:
        with planner_access(state), backward_errors(), transaction(state.conn):
            return backward_plan.withdraw(state.conn, body, current_time())

    @router.get("/start-delay", response_model=start_delay.StartDelayOut)
    def get_start_delay(day: date | None = None) -> start_delay.StartDelayOut:
        with planner_access(state):
            return start_delay.snapshot(state.conn, current_time(), day)

    @router.put("/start-delay", response_model=start_delay.StartDelayOut)
    def set_start_delay(body: start_delay.ScheduleRequest) -> start_delay.StartDelayOut:
        try:
            with planner_access(state), transaction(state.conn):
                return start_delay.schedule(state.conn, body, current_time())
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @router.post("/start-delay/link", response_model=start_delay.StartDelayOut)
    def link_start_delay(body: start_delay.LinkRequest) -> start_delay.StartDelayOut:
        try:
            with planner_access(state), transaction(state.conn):
                return start_delay.link_session(state.conn, body, current_time())
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    return router
