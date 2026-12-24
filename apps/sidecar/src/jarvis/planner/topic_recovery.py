"""Explicit owner-attested recovery of whole dated topic allocations; never completion detection."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictBool

from jarvis.planner import long_range, mock_calendar, multiday, topic_day
from jarvis.syllabus.active_ontology import CheckedRoster, active_microtheme


def _iso_day(value: object) -> date:
    if type(value) is date:
        return value
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("Use an ISO calendar date.")
    parsed = date.fromisoformat(value)
    if parsed.isoformat() != value:
        raise ValueError("Use an ISO calendar date.")
    return parsed


Day = Annotated[date, BeforeValidator(_iso_day)]
Minutes = Annotated[int, Field(strict=True, ge=0, le=960)]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceChoice(Closed):
    source_day: Day
    node_id: topic_day.NodeId
    source_plan_digest: topic_day.Digest


class EligibleSource(SourceChoice):
    title: str
    minutes: int


class MoveChoice(SourceChoice):
    destination_day: Day


class ResolvedMove(MoveChoice):
    source_snapshot_sha256: topic_day.Digest
    minutes: int
    title: str
    source_focus_seconds: int | None
    source_verified_seconds: int | None


class Capacity(Closed):
    day: Day
    capacity_minutes: Minutes | None
    review_reserve_minutes: Minutes | None


class RecoveryIn(Closed):
    expected_revision: topic_day.Revision
    owner_uncompleted: StrictBool
    moves: list[MoveChoice] = Field(min_length=1, max_length=12)
    future: list[Capacity] = Field(min_length=1, max_length=7)
    exam_day: Day
    revision_buffer_days: int = Field(strict=True, ge=0, le=730)


class ConfirmRecovery(RecoveryIn):
    preview_digest: topic_day.Digest
    confirmed: StrictBool


class WithdrawRecovery(Closed):
    batch_id: topic_day.Revision
    expected_revision: topic_day.Revision
    confirmed: StrictBool


class Destination(Closed):
    day: Day
    capacity_minutes: int | None
    review_reserve_minutes: int | None
    mock_minutes: int
    recorded_focus_seconds: int | None
    requested_minutes: int
    remaining_minutes: int | None
    shortfall_minutes: int | None
    status: Literal["ready", "unknown", "collision", "insufficient"]
    draft: topic_day.TopicDayOut | None


class RecoveryPreview(Closed):
    today: Day
    schedule_revision: topic_day.Revision
    preview_digest: topic_day.Digest
    ready: bool
    moves: list[ResolvedMove]
    destinations: list[Destination]
    total_moved_minutes: int
    preview_only: Literal[True] = True


class RecoveryRecord(Closed):
    batch: topic_day.RecoveryBatch
    can_withdraw: bool


class Eligible(Closed):
    today: Day
    revision: topic_day.Revision
    roster_available: bool
    sources: list[EligibleSource]
    recoveries: list[RecoveryRecord]


class TopicRecoveryCommitted(Closed):
    revision: topic_day.Revision
    batch: topic_day.RecoveryBatch
    added_dates: list[str]


class Withdrawn(Closed):
    revision: topic_day.Revision
    removed_dates: list[str]


def _source(
    conn: sqlite3.Connection,
    schedule: topic_day.TopicSchedule,
    choice: SourceChoice,
    today: date,
    roster: CheckedRoster,
) -> topic_day.TopicAllocation:
    source = schedule.plans.get(choice.source_day.isoformat())
    if not 1 <= (today - choice.source_day).days <= 30:
        raise ValueError("Choose only historical dates within the previous 30 days.")
    if (
        source is None
        or source.draft.preview_digest != choice.source_plan_digest
        or topic_day._stamp_matches(conn, source.draft.ontology_stamp, roster) is not True
        or not topic_day.valid_recovery_budget(source.draft)
        or conn.execute("select 1 from setting where key=?", (f"plan:{choice.source_day}",)).fetchone()
        is not None
    ):
        raise topic_day.Conflict(
            "Historical topic allocation or its current edition is unavailable. Refresh."
        )
    if any(
        move.source_day == choice.source_day and move.node_id == choice.node_id
        for batch in schedule.recoveries
        for move in batch.moves
    ):
        raise topic_day.Conflict("This historical allocation has already been carried forward.")
    selected = [topic for topic in source.draft.topics if topic.node_id == choice.node_id]
    if (
        len(selected) != 1
        or selected[0].kind != "microtheme"
        or not selected[0].reviewed
        or active_microtheme(conn, choice.node_id, roster=roster) is None
    ):
        raise topic_day.Conflict("Choose an exact current reviewed microtheme allocation.")
    return selected[0]


def eligible(conn: sqlite3.Connection, now: datetime, *, roster: CheckedRoster | None) -> Eligible:
    today = now.astimezone().date()
    schedule = topic_day._schedule(conn)
    sources = []
    if roster is not None:
        for day, plan in sorted(schedule.plans.items()):
            source_day = date.fromisoformat(day)
            if not 1 <= (today - source_day).days <= 30:
                continue
            for topic in plan.draft.topics:
                choice = SourceChoice(
                    source_day=source_day, node_id=topic.node_id, source_plan_digest=plan.draft.preview_digest
                )
                try:
                    exact = _source(conn, schedule, choice, today, roster)
                except topic_day.Conflict:
                    continue
                sources.append(
                    EligibleSource(**choice.model_dump(), title=exact.title, minutes=exact.minutes)
                )
    future = {
        date.fromisoformat(day)
        for batch in schedule.recoveries
        for day in batch.destinations
        if date.fromisoformat(day) > today
    }
    focus, _, _ = multiday._records(conn, future, today) if future else ({}, {}, [])
    return Eligible(
        today=today,
        revision=schedule.revision,
        roster_available=roster is not None,
        sources=sources,
        recoveries=[
            RecoveryRecord(
                batch=batch,
                can_withdraw=all(
                    date.fromisoformat(day) > today and focus.get(date.fromisoformat(day)) == 0
                    for day in batch.destinations
                ),
            )
            for batch in schedule.recoveries
        ],
    )


def _exact_draft(
    conn: sqlite3.Connection,
    day: date,
    total: int,
    review: int,
    allocation: Counter,
    booked: int,
    now: datetime,
    roster: CheckedRoster,
) -> topic_day.TopicDayOut:
    draft = topic_day.preview(
        conn,
        topic_day.TopicDayIn(day=day, available_minutes=total, node_ids=list(allocation)),
        now,
        roster=roster,
    )
    if draft["status"] != "ready" or draft["mock_booked_minutes"] != booked:
        raise topic_day.Conflict("Destination reservations changed; preview again.")
    for item in draft["topics"]:
        item["minutes"] = allocation[item["node_id"]]
    by_subject: dict[str, dict] = {}
    for item in draft["topics"]:
        group = by_subject.setdefault(
            item["subject_id"],
            {"subject_id": item["subject_id"], "title": item["subject_title"], "minutes": 0},
        )
        group["minutes"] += item["minutes"]
    moved = sum(allocation.values())
    draft.update(
        topics=draft["topics"],
        subjects=list(by_subject.values()),
        study_minutes=moved,
        review_minutes=review,
        unallocated_minutes=total - booked - review - moved,
    )
    draft["notes"].append(
        "Owner-attested whole missed allocations carried from dated plans. "
        "Future review reserve is owner-entered. "
        "No completion, coverage, study credit or timed appointment is inferred."
    )
    result = topic_day.TopicDayOut.model_validate({**draft, "preview_digest": "0" * 64})
    result = result.model_copy(update={"preview_digest": topic_day.recovery_draft_digest(result)})
    if not topic_day.valid_recovery_budget(result):
        raise topic_day.Conflict("Destination minute conservation failed.")
    return result


def preview(
    conn: sqlite3.Connection, body: RecoveryIn, now: datetime, *, roster: CheckedRoster
) -> RecoveryPreview:
    if not body.owner_uncompleted:
        raise ValueError("Attest explicitly that every selected whole allocation remains uncompleted.")
    today = now.astimezone().date()
    schedule = topic_day._check_revision(conn, body.expected_revision)
    if (
        not 1 <= (body.exam_day - today).days <= 730
        or body.revision_buffer_days > (body.exam_day - today).days
    ):
        raise ValueError("Choose an exam date and final buffer within the next 730 days.")
    end_learning = body.exam_day - timedelta(days=body.revision_buffer_days)
    days = {row.day: row for row in body.future}
    if (
        len(days) != len(body.future)
        or set(days) != {move.destination_day for move in body.moves}
        or any(not 1 <= (day - today).days <= 7 or day >= end_learning for day in days)
    ):
        raise ValueError(
            "Use distinct explicitly chosen destinations in the next seven days before the exam buffer."
        )
    keys = {(move.source_day, move.node_id) for move in body.moves}
    if len(keys) != len(body.moves):
        raise ValueError("Select each historical allocation once, as a whole.")
    if len(schedule.plans) + len(days) > 366 or len(schedule.recoveries) >= 366:
        raise ValueError("Topic schedule or recovery ledger is full.")
    date_set = set(days) | {move.source_day for move in body.moves}
    focus, verified, evidence = multiday._records(conn, date_set, today)
    moves = []
    allocations: dict[date, Counter] = {}
    for choice in body.moves:
        source = _source(conn, schedule, choice, today, roster)
        moves.append(
            ResolvedMove(
                **choice.model_dump(),
                source_snapshot_sha256=topic_day.recovery_source_digest(
                    schedule.plans[choice.source_day.isoformat()]
                ),
                minutes=source.minutes,
                title=source.title,
                source_focus_seconds=focus[choice.source_day],
                source_verified_seconds=verified[choice.source_day],
            )
        )
        allocations.setdefault(choice.destination_day, Counter())[choice.node_id] += source.minutes
    raw_calendar = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)) from setting where key=?",
        (mock_calendar.KEY,),
    ).fetchone()
    if raw_calendar is not None and (raw_calendar[0] != "text" or raw_calendar[1] > 128 * 1024):
        raise topic_day.Conflict("Saved mock calendar is unreadable.")
    calendar = mock_calendar.load(conn)
    intervals = long_range._mock_intervals(calendar)
    destinations = []
    for day, cap in sorted(days.items()):
        booked = long_range._mock_minutes(intervals, day)
        requested = sum(allocations[day].values())
        remaining = shortfall = None
        draft = None
        if (
            day.isoformat() in schedule.plans
            or conn.execute("select 1 from setting where key=?", (f"plan:{day}",)).fetchone() is not None
            or (focus[day] is not None and focus[day] > 0)
        ):
            status = "collision"
        elif cap.capacity_minutes is None or cap.review_reserve_minutes is None or focus[day] is None:
            status = "unknown"
        else:
            balance = cap.capacity_minutes - booked - cap.review_reserve_minutes - requested
            remaining = max(0, balance)
            shortfall = max(0, -balance)
            if balance < 0:
                status = "insufficient"
            else:
                status = "ready"
                draft = _exact_draft(
                    conn,
                    day,
                    cap.capacity_minutes,
                    cap.review_reserve_minutes,
                    allocations[day],
                    booked,
                    now,
                    roster,
                )
        destinations.append(
            Destination(
                day=day,
                capacity_minutes=cap.capacity_minutes,
                review_reserve_minutes=cap.review_reserve_minutes,
                mock_minutes=booked,
                recorded_focus_seconds=focus[day],
                requested_minutes=requested,
                remaining_minutes=remaining,
                shortfall_minutes=shortfall,
                status=status,
                draft=draft,
            )
        )
    payload = {
        "today": str(today),
        "schedule_revision": schedule.revision,
        "request": body.model_dump(mode="json", include=set(RecoveryIn.model_fields)),
        "roster": (roster.generation, roster.roster_sha256),
        "source_plans": [
            schedule.plans[day].model_dump(mode="json")
            for day in sorted({move.source_day.isoformat() for move in body.moves})
        ],
        "calendar": calendar.model_dump(mode="json"),
        "evidence": evidence,
        "moves": [move.model_dump(mode="json") for move in moves],
        "destinations": [item.model_dump(mode="json") for item in destinations],
    }
    digest = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()
    return RecoveryPreview(
        today=today,
        schedule_revision=schedule.revision,
        preview_digest=digest,
        ready=all(item.status == "ready" for item in destinations),
        moves=moves,
        destinations=destinations,
        total_moved_minutes=sum(move.minutes for move in moves),
    )


def confirm(
    conn: sqlite3.Connection, body: ConfirmRecovery, now: datetime, *, roster: CheckedRoster
) -> TopicRecoveryCommitted:
    if not body.confirmed:
        raise ValueError("Explicitly confirm moving the selected whole allocations.")
    schedule = topic_day._check_revision(conn, body.expected_revision)
    result = preview(conn, body, now, roster=roster)
    if not result.ready or result.preview_digest != body.preview_digest:
        raise topic_day.Conflict("Recovery evidence changed or does not fit. Preview again.")
    timestamp = now.astimezone(UTC).isoformat()
    digests = {}
    for dest in result.destinations:
        assert dest.draft is not None
        day = dest.day.isoformat()
        schedule.plans[day] = topic_day.ConfirmedTopicPlan(confirmed_at=timestamp, draft=dest.draft)
        digests[day] = dest.draft.preview_digest
    batch = topic_day.RecoveryBatch(
        id=uuid4().hex,
        confirmed_at=timestamp,
        destinations=digests,
        moves=[
            topic_day.RecoveryMove.model_validate(
                move.model_dump(include=set(topic_day.RecoveryMove.model_fields))
            )
            for move in result.moves
        ],
    )
    saved = topic_day._store(conn, schedule.plans, [*schedule.recoveries, batch])
    return TopicRecoveryCommitted(revision=saved.revision, batch=batch, added_dates=sorted(digests))


def withdraw(conn: sqlite3.Connection, body: WithdrawRecovery, now: datetime) -> Withdrawn:
    if not body.confirmed:
        raise ValueError("Explicitly confirm withdrawing all destination allocations in this recovery.")
    schedule = topic_day._check_revision(conn, body.expected_revision)
    batch = next((record for record in schedule.recoveries if record.id == body.batch_id), None)
    if batch is None:
        raise topic_day.Conflict("Saved recovery no longer exists.")
    today = now.astimezone().date()
    days = {date.fromisoformat(day) for day in batch.destinations}
    if any(day <= today for day in days):
        raise topic_day.Conflict("Withdraw recovery only before all destination days.")
    focus, _, _ = multiday._records(conn, days, today)
    if any(focus[day] != 0 for day in days):
        raise topic_day.Conflict("Cannot withdraw a destination with recorded or unknown focus.")
    for day in batch.destinations:
        del schedule.plans[day]
    saved = topic_day._store(
        conn, schedule.plans, [record for record in schedule.recoveries if record.id != batch.id]
    )
    return Withdrawn(revision=saved.revision, removed_dates=sorted(batch.destinations))
