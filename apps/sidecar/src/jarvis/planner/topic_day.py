"""Date-bound, read-only topical allocation using the existing study authorities."""

from __future__ import annotations

import hashlib
import json
import math
import re
import sqlite3
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StrictBool, ValidationError

from jarvis.coverage.service import coverage_nodes
from jarvis.planner import mock_calendar
from jarvis.planner.service import MIN_STUDY_BLOCK, REVIEW_CAP, REVIEW_MAX_SHARE, REVIEW_MIN
from jarvis.review.fsrs_service import queue
from jarvis.syllabus.active_ontology import CheckedRoster, checked_roster

NodeId = Annotated[str, Field(min_length=1, max_length=200)]
Revision = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
KEY = "owner_topic_day_schedule_v1"
MAX_SCHEDULE_CHARS = 16 * 1024 * 1024


class Conflict(ValueError):
    pass


class OntologyIntegrityConflict(Conflict):
    """Observed corruption must retire authority after the snapshot closes."""


def current_roster(conn: sqlite3.Connection, *, available: bool) -> CheckedRoster:
    if not available:
        raise Conflict("Current syllabus roster unavailable; reload before planning.")
    try:
        roster = checked_roster(conn, available=True)
    except sqlite3.Error:
        raise OntologyIntegrityConflict("Current syllabus roster integrity failed.") from None
    if roster is None:
        raise OntologyIntegrityConflict("Current syllabus roster integrity failed.")
    return roster


class TopicDayIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date
    available_minutes: int = Field(strict=True, ge=15, le=960)
    node_ids: list[NodeId] = Field(min_length=1, max_length=12)


class TopicAllocation(BaseModel):
    node_id: str
    title: str
    kind: Literal["subject", "topic", "microtheme"]
    subject_id: str
    subject_title: str
    minutes: int
    coverage_percent: int | None
    target_pages: int | None
    verified_pages: float
    reviewed: bool
    source: str
    subject_due_today: int | None


class SubjectAllocation(BaseModel):
    subject_id: str
    title: str
    minutes: int


class OntologyStamp(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1]
    ontology_generation: Digest
    roster_sha256: Digest
    lineages: dict[NodeId, Digest] = Field(min_length=1, max_length=12)


class TopicDayOut(BaseModel):
    day: date
    available_minutes: int
    mock_booked_minutes: int
    mock_reserved_minutes: int
    mock_over_budget_minutes: int
    review_eligible_now: int | None
    review_minutes: int
    study_minutes: int
    unallocated_minutes: int
    status: Literal["ready", "needs_adjustment", "existing_commitment"]
    topics: list[TopicAllocation]
    subjects: list[SubjectAllocation]
    notes: list[str]
    preview_digest: str
    schedule_revision: Revision
    existing_topic_plan: bool
    ontology_stamp: OntologyStamp | None = None


class ConfirmTopicDay(TopicDayIn):
    preview_digest: str = Field(pattern=r"^[0-9a-f]{64}$")
    expected_revision: Revision
    confirmed: StrictBool
    replace_existing: StrictBool


class ClearTopicDay(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date
    expected_revision: Revision
    confirmed: StrictBool


class ConfirmedTopicPlan(BaseModel):
    confirmed_at: str
    draft: TopicDayOut


class RecoveryMove(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    source_day: date
    node_id: NodeId
    source_plan_digest: Digest
    source_snapshot_sha256: Digest
    minutes: int = Field(ge=MIN_STUDY_BLOCK, le=960)
    destination_day: date


class RecoveryBatch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: Revision
    confirmed_at: str
    moves: list[RecoveryMove] = Field(min_length=1, max_length=12)
    destinations: dict[str, Digest] = Field(min_length=1, max_length=7)


class TopicSchedule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: Revision
    plans: dict[str, ConfirmedTopicPlan] = Field(max_length=366)
    recoveries: list[RecoveryBatch] = Field(default_factory=list, max_length=366)


class TopicScheduleView(BaseModel):
    revision: Revision
    day: date
    confirmed_dates: list[str]
    saved: ConfirmedTopicPlan | None
    saved_authority_matches: bool | None = None


def _unique_pairs(pairs: list[tuple]) -> dict:
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError("Duplicate schedule field.")
        out[key] = value
    return out


def valid_recovery_budget(draft: TopicDayOut) -> bool:
    minutes = [
        draft.available_minutes,
        draft.mock_booked_minutes,
        draft.mock_reserved_minutes,
        draft.mock_over_budget_minutes,
        draft.review_minutes,
        draft.study_minutes,
        draft.unallocated_minutes,
    ]
    if not all(type(value) is int and 0 <= value <= 960 for value in minutes):
        return False
    if (
        draft.status != "ready"
        or draft.mock_booked_minutes != draft.mock_reserved_minutes
        or draft.mock_over_budget_minutes != 0
        or draft.mock_reserved_minutes
        + draft.review_minutes
        + draft.study_minutes
        + draft.unallocated_minutes
        != draft.available_minutes
        or not 1 <= len(draft.topics) <= 12
        or len({topic.node_id for topic in draft.topics}) != len(draft.topics)
        or not all(
            type(topic.minutes) is int and MIN_STUDY_BLOCK <= topic.minutes <= 960 for topic in draft.topics
        )
        or sum(topic.minutes for topic in draft.topics) != draft.study_minutes
    ):
        return False
    subjects: Counter = Counter()
    for topic in draft.topics:
        subjects[topic.subject_id] += topic.minutes
    return (
        len(draft.subjects) == len(subjects)
        and all(type(subject.minutes) is int and subject.minutes > 0 for subject in draft.subjects)
        and {subject.subject_id: subject.minutes for subject in draft.subjects} == subjects
    )


def recovery_source_digest(plan: ConfirmedTopicPlan) -> str:
    return hashlib.sha256(
        json.dumps(plan.model_dump(mode="json"), sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def recovery_draft_digest(draft: TopicDayOut) -> str:
    return hashlib.sha256(
        json.dumps(
            draft.model_dump(mode="json", exclude={"preview_digest"}), sort_keys=True, separators=(",", ":")
        ).encode()
    ).hexdigest()


def _validate_recoveries(schedule: TopicSchedule) -> None:
    ids = set()
    consumed = set()
    used_destinations = set()
    for batch in schedule.recoveries:
        if batch.id in ids or datetime.fromisoformat(batch.confirmed_at).utcoffset() is None:
            raise ValueError("Invalid recovery receipt.")
        ids.add(batch.id)
        destinations = {move.destination_day.isoformat() for move in batch.moves}
        if destinations != set(batch.destinations) or used_destinations.intersection(destinations):
            raise ValueError("Overlapping recovery destinations.")
        used_destinations.update(destinations)
        expected_topics: dict[str, Counter] = {}
        for move in batch.moves:
            source_day, destination_day = move.source_day.isoformat(), move.destination_day.isoformat()
            source = schedule.plans.get(source_day)
            destination = schedule.plans.get(destination_day)
            key = (source_day, move.node_id)
            if (
                key in consumed
                or move.source_day >= move.destination_day
                or source is None
                or destination is None
                or source.draft.preview_digest != move.source_plan_digest
                or recovery_source_digest(source) != move.source_snapshot_sha256
                or not valid_recovery_budget(source.draft)
                or not valid_recovery_budget(destination.draft)
            ):
                raise ValueError("Invalid or duplicate recovery source.")
            consumed.add(key)
            allocations = [topic for topic in source.draft.topics if topic.node_id == move.node_id]
            if (
                len(allocations) != 1
                or allocations[0].kind != "microtheme"
                or not allocations[0].reviewed
                or allocations[0].minutes != move.minutes
            ):
                raise ValueError("Recovery source is not an exact reviewed whole allocation.")
            left, right = source.draft.ontology_stamp, destination.draft.ontology_stamp
            if (
                left is None
                or right is None
                or (left.ontology_generation, left.roster_sha256)
                != (right.ontology_generation, right.roster_sha256)
                or move.node_id not in left.lineages
                or left.lineages.get(move.node_id) != right.lineages.get(move.node_id)
            ):
                raise ValueError("Recovery source lineage changed.")
            expected_topics.setdefault(destination_day, Counter())[move.node_id] += move.minutes
        for day, digest in batch.destinations.items():
            plan = schedule.plans[day]
            if (
                plan.confirmed_at != batch.confirmed_at
                or plan.draft.preview_digest != digest
                or recovery_draft_digest(plan.draft) != digest
                or {topic.node_id: topic.minutes for topic in plan.draft.topics} != expected_topics[day]
                or not all(topic.kind == "microtheme" and topic.reviewed for topic in plan.draft.topics)
            ):
                raise ValueError("Recovery destination changed or lost estimated minutes.")


def recovery_involved(schedule: TopicSchedule, day: str) -> bool:
    return any(
        day in batch.destinations or any(move.source_day.isoformat() == day for move in batch.moves)
        for batch in schedule.recoveries
    )


def parse_schedule(raw: str) -> TopicSchedule:
    """Use the same typed persisted-record validation for planner and aggregate readers."""
    try:
        if not isinstance(raw, str) or len(raw) > MAX_SCHEDULE_CHARS:
            raise ValueError("Invalid stored schedule")
        json.loads(raw, object_pairs_hook=_unique_pairs)
        schedule = TopicSchedule.model_validate_json(raw, strict=True)
        if (schedule.plans or schedule.recoveries) and schedule.revision == "0" * 32:
            raise ValueError("Unconfirmed schedule")
        if any(
            day != plan.draft.day.isoformat()
            or plan.draft.status != "ready"
            or not re.fullmatch(r"[0-9a-f]{64}", plan.draft.preview_digest)
            or datetime.fromisoformat(plan.confirmed_at).utcoffset() is None
            or (
                plan.draft.ontology_stamp is not None
                and set(plan.draft.ontology_stamp.lineages) != {t.node_id for t in plan.draft.topics}
            )
            for day, plan in schedule.plans.items()
        ):
            raise ValueError("Invalid schedule")
        _validate_recoveries(schedule)
        return schedule
    except (ValidationError, ValueError, TypeError, OverflowError, RecursionError, KeyError) as exc:
        raise Conflict("Saved topic schedule is unreadable. Clear it through Study history.") from exc


def _schedule(conn: sqlite3.Connection) -> TopicSchedule:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return TopicSchedule(revision="0" * 32, plans={})
    return parse_schedule(row[0])


def _stamp_matches(conn: sqlite3.Connection, stamp: OntologyStamp | None, roster: CheckedRoster | None):
    if stamp is None or roster is None:
        return None
    if (stamp.ontology_generation, stamp.roster_sha256) != (roster.generation, roster.roster_sha256):
        return False
    marks = ",".join("?" for _ in stamp.lineages)
    current = {
        row["node_id"]: row["lineage_sha256"]
        for row in conn.execute(
            "select node_id,lineage_sha256 from ontology_loaded_node "
            f"where generation=? and node_id in ({marks})",
            (roster.generation, *stamp.lineages),
        )
    }
    return current == stamp.lineages


def schedule_view(
    conn: sqlite3.Connection, day: date, *, roster: CheckedRoster | None = None
) -> TopicScheduleView:
    schedule = _schedule(conn)
    saved = schedule.plans.get(day.isoformat())
    return TopicScheduleView(
        revision=schedule.revision,
        day=day,
        confirmed_dates=sorted(schedule.plans),
        saved=saved,
        saved_authority_matches=_stamp_matches(conn, saved.draft.ontology_stamp if saved else None, roster),
    )


def has_schedule(conn: sqlite3.Connection, day: date) -> bool:
    return day.isoformat() in _schedule(conn).plans


def _store(
    conn: sqlite3.Connection,
    plans: dict[str, ConfirmedTopicPlan],
    recoveries: list[RecoveryBatch] | None = None,
) -> TopicSchedule:
    fields = {"revision": uuid4().hex, "plans": plans}
    if recoveries:
        fields["recoveries"] = recoveries
    schedule = TopicSchedule(**fields)
    _validate_recoveries(schedule)
    raw = schedule.model_dump_json(exclude_unset=True)
    if len(raw) > MAX_SCHEDULE_CHARS:
        raise ValueError("The saved topic schedule exceeds its bound.")
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, raw),
    )
    return schedule


def rotate_restored_revision(conn: sqlite3.Connection) -> None:
    current = _schedule(conn)
    _store(conn, current.plans, current.recoveries)


def _check_revision(conn: sqlite3.Connection, revision: str) -> TopicSchedule:
    schedule = _schedule(conn)
    if schedule.revision != revision:
        raise Conflict("Saved topic schedule changed. Refresh and preview again.")
    return schedule


def confirm(
    conn: sqlite3.Connection, request: ConfirmTopicDay, now: datetime, *, roster: CheckedRoster
) -> TopicScheduleView:
    if not request.confirmed:
        raise ValueError("Confirm this dated schedule explicitly.")
    schedule = _check_revision(conn, request.expected_revision)
    draft = preview(
        conn,
        TopicDayIn(day=request.day, available_minutes=request.available_minutes, node_ids=request.node_ids),
        now,
        roster=roster,
    )
    if draft["preview_digest"] != request.preview_digest or draft["status"] != "ready":
        raise Conflict("Draft evidence changed or an ordinary plan exists. Preview again.")
    day = request.day.isoformat()
    existing = day in schedule.plans
    if recovery_involved(schedule, day):
        raise Conflict("This date is part of a saved recovery. Withdraw the eligible recovery first.")
    if existing != request.replace_existing:
        raise Conflict("A saved plan exists or was removed. Explicit replacement requires a fresh preview.")
    if not existing and len(schedule.plans) >= 366:
        raise ValueError("Remove an old topic schedule before saving another.")
    schedule.plans[day] = ConfirmedTopicPlan(
        confirmed_at=now.astimezone(UTC).isoformat(), draft=TopicDayOut.model_validate(draft)
    )
    _store(conn, schedule.plans, schedule.recoveries)
    return schedule_view(conn, request.day, roster=roster)


def clear(conn: sqlite3.Connection, request: ClearTopicDay) -> TopicScheduleView:
    if not request.confirmed:
        raise ValueError("Confirm removal explicitly.")
    schedule = _check_revision(conn, request.expected_revision)
    day = request.day.isoformat()
    if day not in schedule.plans:
        raise Conflict("This date has no confirmed topic schedule.")
    if recovery_involved(schedule, day):
        raise Conflict("This date is part of a saved recovery. Withdraw the eligible recovery first.")
    del schedule.plans[day]
    _store(conn, schedule.plans, schedule.recoveries)
    return schedule_view(conn, request.day)


def privacy_count(conn: sqlite3.Connection) -> int:
    from jarvis.planner import backward_plan  # the saved exam plan is owner planning data like this one

    try:
        return len(_schedule(conn).plans) + backward_plan.privacy_count(conn)
    except Conflict:
        return 1 + backward_plan.privacy_count(conn)


def privacy_clear(conn: sqlite3.Connection) -> None:
    from jarvis.planner import backward_plan

    # Rotate even an empty schedule so old approvals cannot resurrect cleared plans.
    _store(conn, {})
    backward_plan.privacy_clear(conn)


def _mock_minutes(conn: sqlite3.Connection, day: date) -> int:
    start = datetime.combine(day, time.min).astimezone(UTC)
    finish = datetime.combine(day + timedelta(days=1), time.min).astimezone(UTC)
    overlaps = []
    for event in mock_calendar.load(conn).items:
        first = datetime.fromisoformat(event.starts_utc)
        if first.utcoffset() is None:
            raise mock_calendar.Conflict("Saved mock calendar contains an invalid time.")
        first = first.astimezone(UTC)
        last = first + timedelta(minutes=event.duration_minutes)
        left, right = max(start, first), min(finish, last)
        if left < right:
            overlaps.append((left, right))
    merged: list[tuple[datetime, datetime]] = []
    for left, right in sorted(overlaps):
        if merged and left <= merged[-1][1]:
            merged[-1] = merged[-1][0], max(merged[-1][1], right)
        else:
            merged.append((left, right))
    return math.ceil(sum((right - left).total_seconds() for left, right in merged) / 60)


def _ancestors(nodes: dict, node_id: str) -> list[str]:
    result = []
    while node_id:
        if node_id not in nodes or node_id in result:
            raise ValueError("Selected syllabus hierarchy is unavailable or invalid.")
        result.append(node_id)
        node_id = nodes[node_id]["parent_id"]
    return result


def preview(conn: sqlite3.Connection, request: TopicDayIn, now: datetime, *, roster: CheckedRoster) -> dict:
    today = now.astimezone().date()
    if not today <= request.day <= today + timedelta(days=365):
        raise ValueError("Choose today or a date in the next 365 days.")
    if len(set(request.node_ids)) != len(request.node_ids):
        raise ValueError("Choose unique syllabus nodes.")
    nodes = {
        row["id"]: dict(row)
        for row in conn.execute(
            "select n.id,n.parent_id,n.title,n.kind,n.reviewed,n.source,a.lineage_sha256 "
            "from syllabus_node n join ontology_loaded_node a on n.id=a.node_id where a.generation=?",
            (roster.generation,),
        )
    }
    selected = set(request.node_ids)
    scopes = {}
    for node_id in request.node_ids:
        if node_id not in nodes or nodes[node_id]["kind"] not in ("subject", "topic", "microtheme"):
            raise ValueError("Choose a current active subject, topic or microtheme.")
        ancestors = _ancestors(nodes, node_id)
        if selected.intersection(ancestors[1:]):
            raise ValueError("Choose a parent topic or its descendants, not both.")
        subject = next((x for x in ancestors if nodes[x]["kind"] == "subject"), None)
        if subject is None:
            raise ValueError("Selected node has no known subject.")
        scopes[node_id] = subject

    coverage = {row["id"]: row for row in coverage_nodes(conn, active_generation=roster.generation)}
    due = queue(conn, now) if request.day == today else None
    due_by_subject = Counter(row["subject"] for row in due) if due is not None else None
    topics = []
    for nid, subject in scopes.items():
        evidence = coverage.get(nid)
        if evidence is None:
            raise ValueError("Selected syllabus node has no coverage projection.")
        topics.append(
            {
                "node_id": nid,
                "title": nodes[nid]["title"],
                "kind": nodes[nid]["kind"],
                "subject_id": subject,
                "subject_title": nodes[subject]["title"],
                "minutes": 0,
                "coverage_percent": evidence["percent"],
                "target_pages": evidence["target_pages"],
                "verified_pages": evidence["verified_pages"],
                "reviewed": bool(nodes[nid]["reviewed"]),
                "source": nodes[nid]["source"],
                "subject_due_today": due_by_subject[subject] if due_by_subject is not None else None,
            }
        )
    topics.sort(
        key=lambda item: (
            -(item["subject_due_today"] or 0),
            item["coverage_percent"] is None,
            item["coverage_percent"] if item["coverage_percent"] is not None else 101,
            item["node_id"],
        )
    )
    total = request.available_minutes
    booked = _mock_minutes(conn, request.day)
    reserved = min(total, booked)
    remaining = total - reserved
    notes = [
        "Device-local calendar day. Mock appointments reserve their union duration within this day.",
        "Coverage uses historical tagged-page evidence of active nodes; not current-edition mastery.",
        "Study blocks are minute budgets, not timed appointments. No study credit is granted by planning.",
    ]
    if any(not item["reviewed"] for item in topics):
        notes.append(
            "Unreviewed active draft nodes are owner planning estimates, not reviewed official coverage."
        )
    if due is None:
        notes.append(
            "Future review eligibility is unknown; refresh on the day before relying on this budget."
        )
    review = 0
    committed = conn.execute("select 1 from setting where key=?", (f"plan:{request.day}",)).fetchone()
    status = "ready"
    if committed:
        status = "existing_commitment"
        notes.append("An ordinary plan already exists for this day. This draft cannot replace it.")
    else:
        cap = min(REVIEW_CAP, int(REVIEW_MAX_SHARE * remaining))
        if due and cap >= REVIEW_MIN:
            review = max(REVIEW_MIN, min(len(due), cap))
        remaining -= review
        if remaining < MIN_STUDY_BLOCK * len(topics) or booked > total:
            status = "needs_adjustment"
            notes.append(
                "Not enough time for the minimum study block for every selected node. "
                "Adjust the budget or selection."
            )
        else:
            for item in topics:
                item["minutes"] = MIN_STUDY_BLOCK
            remaining -= MIN_STUDY_BLOCK * len(topics)
            index = 0
            while remaining:
                part = min(MIN_STUDY_BLOCK, remaining)
                topics[index % len(topics)]["minutes"] += part
                remaining -= part
                index += 1
    by_subject: dict[str, dict] = {}
    for item in topics:
        group = by_subject.setdefault(
            item["subject_id"],
            {
                "subject_id": item["subject_id"],
                "title": item["subject_title"],
                "minutes": 0,
            },
        )
        group["minutes"] += item["minutes"]
    schedule = _schedule(conn)
    result = {
        "day": request.day,
        "available_minutes": total,
        "mock_booked_minutes": booked,
        "mock_reserved_minutes": reserved,
        "mock_over_budget_minutes": max(0, booked - total),
        "review_eligible_now": len(due) if due is not None else None,
        "review_minutes": review,
        "study_minutes": sum(item["minutes"] for item in topics),
        "unallocated_minutes": remaining,
        "status": status,
        "topics": topics,
        "subjects": list(by_subject.values()),
        "notes": notes,
        "schedule_revision": schedule.revision,
        "existing_topic_plan": request.day.isoformat() in schedule.plans,
        "ontology_stamp": {
            "version": 1,
            "ontology_generation": roster.generation,
            "roster_sha256": roster.roster_sha256,
            "lineages": {nid: nodes[nid]["lineage_sha256"] for nid in request.node_ids},
        },
    }
    payload = json.dumps(result, default=str, sort_keys=True, separators=(",", ":"))
    return {**result, "preview_digest": hashlib.sha256(payload.encode()).hexdigest()}
