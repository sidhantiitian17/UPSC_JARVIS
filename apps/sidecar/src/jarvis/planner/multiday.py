"""Bounded read-only capacity draft; no inferred missed topic, score or plan write."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.planner import mock_calendar, topic_day
from jarvis.planner.service import MIN_STUDY_BLOCK, STUDY_KINDS

MAX_SESSIONS = 10_000


class Capacity(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date
    capacity_minutes: int | None = Field(strict=True, ge=0, le=960)


class RecoveryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    missed_days: list[date] = Field(min_length=1, max_length=7)
    future_days: list[Capacity] = Field(min_length=1, max_length=7)


class SourceDay(BaseModel):
    day: date
    commitment_kind: Literal["generic", "topical", "none", "conflict", "unreadable"]
    committed_study_minutes: int | None
    recorded_focus_seconds: int | None
    verified_receipt_seconds: int | None
    recorded_gap_minutes: int | None


class DraftDay(BaseModel):
    day: date
    capacity_minutes: int | None
    mock_booked_minutes: int
    mock_reserved_minutes: int | None
    existing_commitment_minutes: int | None
    commitment_reserved_minutes: int | None
    recorded_focus_seconds: int | None
    recovery_minutes: int
    unallocated_minutes: int | None
    overbooked_minutes: int | None
    status: Literal["ready", "unknown", "overbooked", "existing_recorded_time"]


class RecoveryDraft(BaseModel):
    today: date
    timezone: Literal["device-local"] = "device-local"
    sources: list[SourceDay]
    days: list[DraftDay]
    unknown_source_days: int
    known_recorded_gap_minutes: int
    allocated_recovery_minutes: int
    unallocated_recorded_gap_minutes: int
    preview_digest: str
    preview_only: Literal[True] = True


def _instant(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    if parsed.utcoffset() is None:
        raise ValueError("Naive recorded study time")
    return parsed.astimezone(UTC)


def _date(value: str) -> date:
    return _instant(value).astimezone().date()


def _opaque_storage(value: object) -> dict[str, str]:
    # Invalid SQLite values are evidence for change detection, not plans or public payloads.
    data = value if isinstance(value, bytes) else str(value).encode("utf-8", errors="surrogatepass")
    return {"storage_type": type(value).__name__, "sha256": hashlib.sha256(data).hexdigest()}


def _minutes(seconds: int) -> int:
    # Conservative whole-minute accounting; partial elapsed minutes are not treated as missed.
    return (seconds + 59) // 60


def _whole(value: object) -> bool:
    return type(value) is int and 0 <= value <= 960


def _commitment(conn: sqlite3.Connection, schedule: topic_day.TopicSchedule, day: date) -> tuple:
    row = conn.execute("select value_json from setting where key=?", (f"plan:{day}",)).fetchone()
    generic = row[0] if row is not None else None
    topical = schedule.plans.get(day.isoformat())
    if row is not None and not isinstance(generic, str):
        return (
            "unreadable",
            None,
            None,
            [_opaque_storage(generic), topical.model_dump(mode="json") if topical is not None else None],
        )
    if generic is not None and topical is not None:
        return "conflict", None, None, [generic, topical.model_dump(mode="json")]
    if generic is not None:
        try:
            if len(generic) > 128 * 1024:
                raise ValueError
            p = json.loads(generic)
            blocks = p["blocks"]
            if (
                not isinstance(blocks, list)
                or len(blocks) > 128
                or not all(
                    isinstance(b, dict)
                    and _whole(b.get("minutes"))
                    and b.get("kind") in (*STUDY_KINDS, "break", "review", "catch_up", "test")
                    for b in blocks
                )
            ):
                raise ValueError
            total = sum(b["minutes"] for b in blocks)
            study = sum(b["minutes"] for b in blocks if b["kind"] in STUDY_KINDS)
            if (
                not _whole(p["free_minutes"])
                or total > p["free_minutes"]
                or type(p["study_minutes"]) is not int
                or study != p["study_minutes"]
            ):
                raise ValueError
            return "generic", study, total, generic
        except (ValueError, TypeError, KeyError, RecursionError):
            return "unreadable", None, None, _opaque_storage(generic)
    if topical is not None:
        p = topical.draft
        total = p.study_minutes + p.review_minutes
        if (
            not all(
                _whole(n)
                for n in (
                    p.study_minutes,
                    p.review_minutes,
                    p.available_minutes,
                    p.mock_reserved_minutes,
                    p.unallocated_minutes,
                )
            )
            or not all(_whole(t.minutes) for t in p.topics)
            or sum(t.minutes for t in p.topics) != p.study_minutes
            or total + p.mock_reserved_minutes + p.unallocated_minutes != p.available_minutes
        ):
            return "unreadable", None, None, topical.model_dump(mode="json")
        return "topical", p.study_minutes, total, topical.model_dump(mode="json")
    return "none", None, 0, None


def _records(conn: sqlite3.Connection, days: set[date], today: date) -> tuple[dict, dict, list]:
    focus = dict.fromkeys(days, 0)
    verified = dict.fromkeys(days, 0)
    start = datetime.combine(min(days), time.min).astimezone(UTC).isoformat()
    end = datetime.combine(max(days) + timedelta(days=1), time.min).astimezone(UTC).isoformat()
    rows = conn.execute(
        "select s.id,s.started_at,s.ended_at,s.focused_seconds,s.status,g.finished_at,g.passed,g.skipped,"
        "g.evidence_status from study_session s left join gate_result g on g.session_id=s.id "
        "where julianday(s.started_at) is null "
        "or (s.ended_at is not null and julianday(s.ended_at) is null) "
        "or (julianday(s.started_at)<julianday(?) "
        "and (s.ended_at is null or julianday(s.ended_at)>=julianday(?))) "
        "or (julianday(s.ended_at)<julianday(s.started_at) "
        "and julianday(s.ended_at)<julianday(?) and julianday(s.started_at)>=julianday(?)) "
        "or (g.finished_at is not null and (julianday(g.finished_at) is null "
        "or (julianday(g.finished_at)>=julianday(?) and julianday(g.finished_at)<julianday(?)))) "
        "order by s.id limit ?",
        (end, start, end, start, start, end, MAX_SESSIONS + 1),
    ).fetchall()
    if len(rows) > MAX_SESSIONS:
        # No claim based on a truncated ledger.
        return dict.fromkeys(days), dict.fromkeys(days), ["unbounded"]
    for row in rows:
        secs = row["focused_seconds"]
        valid_seconds = type(secs) is int and 0 <= secs <= 86400
        try:
            started_at = _instant(row["started_at"])
            ended_at = _instant(row["ended_at"]) if row["ended_at"] is not None else None
            started = started_at.astimezone().date()
            ended = ended_at.astimezone().date() if ended_at is not None else None
            last = ended or today
            affected = {d for d in days if min(started, last) <= d <= max(started, last)}
            valid_seconds = (
                valid_seconds
                and ended_at is not None
                and ended_at >= started_at
                and secs <= (ended_at - started_at).total_seconds()
            )
            if ended == started and row["status"] != "running" and valid_seconds:
                if ended in days and focus[ended] is not None:
                    focus[ended] += secs
            else:
                # A cross-midnight or unfinished session has no exact daily focus split.
                for day in affected:
                    focus[day] = None
        except (ValueError, TypeError, OverflowError):
            focus = dict.fromkeys(days)
            valid_seconds = False
        if row["passed"] == 1 and row["skipped"] == 0 and row["evidence_status"] == SOURCE_TEXT_RESULT:
            try:
                receipt_day = _date(row["finished_at"])
                if receipt_day in days:
                    if not valid_seconds:
                        verified[receipt_day] = None
                    elif verified[receipt_day] is not None:
                        verified[receipt_day] += secs
            except (ValueError, TypeError, OverflowError):
                verified = dict.fromkeys(days)
    return (
        focus,
        verified,
        [
            tuple(_opaque_storage(value) if isinstance(value, bytes) else value for value in row)
            for row in rows
        ],
    )


def preview(conn: sqlite3.Connection, request: RecoveryRequest, now: datetime) -> RecoveryDraft:
    today = now.astimezone().date()
    past = sorted(request.missed_days)
    future = sorted(request.future_days, key=lambda item: item.day)
    if len(set(past)) != len(past) or any(not 1 <= (today - day).days <= 30 for day in past):
        raise ValueError("Choose distinct missed dates within the previous 30 device-local days.")
    if len({item.day for item in future}) != len(future) or any(
        not 1 <= (item.day - today).days <= 7 for item in future
    ):
        raise ValueError("Choose distinct dates within the next seven device-local days.")

    schedule = topic_day._schedule(conn)
    calendar = mock_calendar.load(conn)
    date_set = set(past) | {item.day for item in future}
    focus, verified, evidence = _records(conn, date_set, today)
    commitment = {day: _commitment(conn, schedule, day) for day in sorted(date_set)}
    sources = []
    for day in past:
        kind, study, _, _ = commitment[day]
        elapsed = focus[day]
        gap = max(0, study - _minutes(elapsed)) if study is not None and elapsed is not None else None
        sources.append(
            SourceDay(
                day=day,
                commitment_kind=kind,
                committed_study_minutes=study,
                recorded_focus_seconds=elapsed,
                verified_receipt_seconds=verified[day],
                recorded_gap_minutes=gap,
            )
        )
    known_gap = sum(item.recorded_gap_minutes or 0 for item in sources)
    remaining = known_gap
    draft = []
    for item in future:
        day, budget = item.day, item.capacity_minutes
        _, _, existing, _ = commitment[day]
        booked = topic_day._mock_minutes(conn, day)
        elapsed = focus[day]
        reserved_mock = min(booked, budget) if budget is not None else None
        reserved_commitment = None
        unallocated = overbooked = None
        allocation = 0
        status = "unknown"
        if budget is not None and existing is not None:
            reserved_commitment = min(existing, budget - reserved_mock)
            unallocated = budget - reserved_mock - reserved_commitment
            overbooked = max(0, booked + existing - budget)
            if overbooked:
                status = "overbooked"
            elif elapsed is None:
                status = "unknown"
            elif elapsed > 0:
                # Do not assume whether existing recorded time overlaps the commitment.
                status = "existing_recorded_time"
            else:
                status = "ready"
                possible = min(remaining, unallocated)
                if possible >= MIN_STUDY_BLOCK:
                    allocation = possible
                    remaining -= possible
                    unallocated -= possible
        draft.append(
            DraftDay(
                day=day,
                capacity_minutes=budget,
                mock_booked_minutes=booked,
                mock_reserved_minutes=reserved_mock,
                existing_commitment_minutes=existing,
                commitment_reserved_minutes=reserved_commitment,
                recorded_focus_seconds=elapsed,
                recovery_minutes=allocation,
                unallocated_minutes=unallocated,
                overbooked_minutes=overbooked,
                status=status,
            )
        )
    raw = {
        "today": today.isoformat(),
        "sources": [s.model_dump(mode="json") for s in sources],
        "days": [d.model_dump(mode="json") for d in draft],
        "commitment": [(str(day), value) for day, value in commitment.items()],
        "calendar": calendar.model_dump(mode="json"),
        "schedule_revision": schedule.revision,
        "evidence": evidence,
    }
    digest = hashlib.sha256(json.dumps(raw, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return RecoveryDraft(
        today=today,
        sources=sources,
        days=draft,
        unknown_source_days=sum(s.recorded_gap_minutes is None for s in sources),
        known_recorded_gap_minutes=known_gap,
        allocated_recovery_minutes=known_gap - remaining,
        unallocated_recorded_gap_minutes=remaining,
        preview_digest=digest,
    )
