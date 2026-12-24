"""Read-only backwards capacity draft from explicit owner estimates, never a study commitment."""

from __future__ import annotations

import hashlib
import json
import math
import sqlite3
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.planner import mock_calendar, multiday, topic_day
from jarvis.syllabus.active_ontology import active_microtheme, checked_roster

Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Minutes = Annotated[int, Field(strict=True, ge=0, le=960)]
MAX_DAYS = 730
MAX_ELIGIBLE = 4096


class Conflict(ValueError):
    pass


class OntologyIntegrityConflict(Conflict):
    """Current authority must be retired after the read snapshot closes."""


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Target(Closed):
    node_id: str = Field(min_length=1, max_length=200)
    remaining_minutes: int = Field(strict=True, ge=1, le=100_000)
    lineage_sha256: Digest


class LongRangeRequest(Closed):
    start_day: date
    deadline_day: date
    expected_generation: Digest
    targets: list[Target] = Field(min_length=1, max_length=64)
    weekday_capacity: list[Minutes | None] = Field(min_length=7, max_length=7)
    day_overrides: list[multiday.Capacity] = Field(max_length=MAX_DAYS)
    revision_buffer_days: int = Field(strict=True, ge=0, le=MAX_DAYS)
    review_reserve_minutes: Minutes


class PathNode(BaseModel):
    node_id: str
    title: str
    kind: str


class EligibleNode(BaseModel):
    node_id: str
    title: str
    path: list[PathNode]
    lineage_sha256: Digest


class Eligible(BaseModel):
    ontology_generation: Digest
    roster_sha256: Digest
    nodes: list[EligibleNode]


class Allocation(BaseModel):
    node_id: str
    minutes: int


class Day(BaseModel):
    day: date
    capacity_minutes: int | None
    mock_booked_minutes: int
    existing_commitment_minutes: int | None
    recorded_focus_seconds: int | None
    review_reserve_minutes: int
    mock_reserved_minutes: int | None = None
    commitment_reserved_minutes: int | None = None
    elapsed_reserved_minutes: int | None = None
    review_reserved_minutes: int | None = None
    revision_reserved_minutes: int | None = None
    study_available_minutes: int | None = None
    allocated_minutes: int = 0
    unallocated_minutes: int | None = None
    overbooked_minutes: int | None = None
    status: Literal["ready", "unknown", "overbooked", "revision-buffer"] = "unknown"
    allocations: list[Allocation] = Field(default_factory=list)


class TargetResult(BaseModel):
    node_id: str
    title: str
    requested_minutes: int
    allocated_minutes: int
    shortfall_minutes: int


class Draft(BaseModel):
    today: date
    ontology_generation: Digest
    roster_sha256: Digest
    start_day: date
    deadline_day: date
    days: list[Day]
    targets: list[TargetResult]
    total_requested_minutes: int
    total_allocated_minutes: int
    total_shortfall_minutes: int
    unknown_days: int
    preview_digest: Digest
    preview_only: Literal[True] = True
    notes: list[str]


def eligible(conn: sqlite3.Connection, *, available: bool) -> Eligible:
    if not available:
        raise Conflict("Current syllabus roster is unavailable; reload before planning.")
    try:
        roster = checked_roster(conn, available=True)
    except sqlite3.Error:
        raise OntologyIntegrityConflict("Current syllabus roster integrity check failed.") from None
    if roster is None:
        raise OntologyIntegrityConflict(
            "Current syllabus roster integrity check failed; reload before planning."
        )
    candidates = conn.execute(
        "select a.node_id from ontology_loaded_node a join syllabus_node n on n.id=a.node_id "
        "where a.generation=? and n.kind='microtheme' and n.reviewed=1 order by a.node_id limit ?",
        (roster.generation, MAX_ELIGIBLE + 1),
    ).fetchall()
    if len(candidates) > MAX_ELIGIBLE:
        raise Conflict("Current eligible roster exceeds preview bounds.")
    nodes = []
    for row in candidates:
        active = active_microtheme(conn, row["node_id"], roster=roster)
        if active is None or active.generation != roster.generation:
            raise OntologyIntegrityConflict("Current syllabus roster changed; reload before planning.")
        nodes.append(
            EligibleNode(
                node_id=row["node_id"],
                title=active.path[-1]["title"],
                path=active.path,
                lineage_sha256=active.lineage_sha256,
            )
        )
    return Eligible(ontology_generation=roster.generation, roster_sha256=roster.roster_sha256, nodes=nodes)


def _mock_intervals(calendar: mock_calendar.MockCalendarSnapshot) -> list[tuple[datetime, datetime]]:
    intervals = []
    for event in calendar.items:
        try:
            start = multiday._instant(event.starts_utc)
            entered = datetime.fromisoformat(f"{event.local_date}T{event.local_time}{event.utc_offset}")
            if entered.utcoffset() is None or start != entered.astimezone(UTC):
                raise ValueError
            intervals.append((start, start + timedelta(minutes=event.duration_minutes)))
        except (ValueError, TypeError, OverflowError):
            raise Conflict("Saved mock calendar is unreadable.") from None
    merged: list[tuple[datetime, datetime]] = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _mock_minutes(intervals: list[tuple[datetime, datetime]], day: date) -> int:
    start = datetime.combine(day, time.min).astimezone(UTC)
    end = datetime.combine(day + timedelta(days=1), time.min).astimezone(UTC)
    seconds = sum(max(0, (min(end, right) - max(start, left)).total_seconds()) for left, right in intervals)
    return math.ceil(seconds / 60)


def preview(conn: sqlite3.Connection, body: LongRangeRequest, now: datetime, *, available: bool) -> Draft:
    today = now.astimezone().date()
    horizon = (body.deadline_day - body.start_day).days
    if not 1 <= horizon <= MAX_DAYS or body.start_day < today or body.revision_buffer_days > horizon:
        raise ValueError("Choose 1–730 learning dates before the exam, starting today or later.")
    # Bound the entire calendar range from today, preventing near-date.max overflow.
    if not 1 <= (body.deadline_day - today).days <= MAX_DAYS:
        raise ValueError("Exam date must be within 730 days.")
    dates = [body.start_day + timedelta(days=i) for i in range(horizon)]
    date_set = set(dates)
    overrides = {item.day: item.capacity_minutes for item in body.day_overrides}
    if len(overrides) != len(body.day_overrides) or not set(overrides).issubset(date_set):
        raise ValueError("Use distinct capacity overrides within the learning dates.")
    if len({t.node_id for t in body.targets}) != len(body.targets):
        raise ValueError("Choose distinct reviewed microthemes.")
    roster = eligible(conn, available=available)
    if roster.ontology_generation != body.expected_generation:
        raise Conflict("Syllabus generation changed; select current reviewed microthemes.")
    selected = {n.node_id: n for n in roster.nodes}
    for t in body.targets:
        if t.node_id not in selected or t.lineage_sha256 != selected[t.node_id].lineage_sha256:
            raise Conflict("Selected reviewed microtheme changed or is unavailable.")
    schedule = topic_day._schedule(conn)
    raw_calendar = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)) from setting where key=?",
        (mock_calendar.KEY,),
    ).fetchone()
    if raw_calendar is not None and (raw_calendar[0] != "text" or raw_calendar[1] > 128 * 1024):
        raise Conflict("Saved mock calendar is unreadable.")
    calendar = mock_calendar.load(conn)
    intervals = _mock_intervals(calendar)
    focus, _, evidence = multiday._records(conn, date_set, today)
    commitments = {day: multiday._commitment(conn, schedule, day) for day in dates}
    draft = []
    revision_start = body.deadline_day - timedelta(days=body.revision_buffer_days)
    for day in dates:
        capacity = overrides.get(day, body.weekday_capacity[day.weekday()])
        booked = _mock_minutes(intervals, day)
        existing = commitments[day][2]
        elapsed = focus[day]
        item = Day(
            day=day,
            capacity_minutes=capacity,
            mock_booked_minutes=booked,
            existing_commitment_minutes=existing,
            recorded_focus_seconds=elapsed,
            review_reserve_minutes=body.review_reserve_minutes,
        )
        if capacity is not None and existing is not None and elapsed is not None:
            elapsed_minutes = multiday._minutes(elapsed)
            demands = (booked, existing, elapsed_minutes, body.review_reserve_minutes)
            left = capacity
            for name, demand in zip(
                (
                    "mock_reserved_minutes",
                    "commitment_reserved_minutes",
                    "elapsed_reserved_minutes",
                    "review_reserved_minutes",
                ),
                demands,
                strict=True,
            ):
                reserved = min(demand, left)
                setattr(item, name, reserved)
                left -= reserved
            item.overbooked_minutes = max(0, sum(demands) - capacity)
            item.revision_reserved_minutes = left if day >= revision_start else 0
            left -= item.revision_reserved_minutes
            item.study_available_minutes = left
            item.unallocated_minutes = left
            item.status = (
                "overbooked"
                if item.overbooked_minutes
                else ("revision-buffer" if day >= revision_start else "ready")
            )
        draft.append(item)
    results = []
    for target in body.targets:
        remaining = target.remaining_minutes
        for item in reversed(draft):
            if not remaining:
                break
            if item.status != "ready" or not item.unallocated_minutes:
                continue
            allocated = min(remaining, item.unallocated_minutes)
            item.allocations.append(Allocation(node_id=target.node_id, minutes=allocated))
            item.allocated_minutes += allocated
            item.unallocated_minutes -= allocated
            remaining -= allocated
        results.append(
            TargetResult(
                node_id=target.node_id,
                title=selected[target.node_id].title,
                requested_minutes=target.remaining_minutes,
                allocated_minutes=target.remaining_minutes - remaining,
                shortfall_minutes=remaining,
            )
        )
    requested = sum(t.requested_minutes for t in results)
    allocated = sum(t.allocated_minutes for t in results)
    digest = hashlib.sha256(
        json.dumps(
            {
                "today": str(today),
                "request": body.model_dump(mode="json"),
                "roster": roster.model_dump(mode="json"),
                "days": [d.model_dump(mode="json") for d in draft],
                "schedule_revision": schedule.revision,
                "calendar": calendar.model_dump(mode="json"),
                "commitments": [(str(day), value) for day, value in commitments.items()],
                "elapsed": evidence,
            },
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
    ).hexdigest()
    return Draft(
        today=today,
        ontology_generation=roster.ontology_generation,
        roster_sha256=roster.roster_sha256,
        start_day=body.start_day,
        deadline_day=body.deadline_day,
        days=draft,
        targets=results,
        total_requested_minutes=requested,
        total_allocated_minutes=allocated,
        total_shortfall_minutes=requested - allocated,
        unknown_days=sum(d.status == "unknown" for d in draft),
        preview_digest=digest,
        notes=[
            "Minutes are the ones the owner entered or accepted; no completion forecast or plan commitment.",
            "Mock overlaps merged. Recorded focus and existing commitments reserved separately "
            "because overlap is unknown.",
            "Review reserve is owner-entered, not a future FSRS forecast. "
            "Final revision dates and exam day are excluded from new learning.",
            "Unknown capacity or evidence blocks allocation; the shortfall includes every "
            "unallocated requested minute.",
        ],
    )
