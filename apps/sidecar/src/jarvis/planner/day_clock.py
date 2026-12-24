"""Owner study windows and the wall-clock layout of one day. No study credit, reminders or calendar writes."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from jarvis.planner import mock_calendar

KEY = "planner_windows_v1"
DAY_MINUTES = 24 * 60
START_STEP = 5  # the first block starts on a five-minute mark
Weekday = Annotated[int, Field(strict=True, ge=1, le=7)]
ClockTime = Annotated[str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]


def _minute(value: str) -> int:
    return int(value[:2]) * 60 + int(value[3:])


def clock_label(minute: int) -> str:
    return f"{minute // 60 % 24:02d}:{minute % 60:02d}"


def later(label: str, minutes: int) -> str:
    return clock_label(_minute(label) + minutes)


class Window(BaseModel):
    """A same-day window. An end of 00:00 means midnight; a later night needs a second window."""

    model_config = ConfigDict(extra="forbid")
    weekdays: list[Weekday] = Field(min_length=1, max_length=7)
    start: ClockTime
    end: ClockTime

    @property
    def span(self) -> tuple[int, int]:
        return _minute(self.start), _minute(self.end) or DAY_MINUTES

    @model_validator(mode="after")
    def _forward(self) -> Window:
        if len(set(self.weekdays)) != len(self.weekdays):
            raise ValueError("Choose each weekday once.")
        if self.span[0] >= self.span[1]:
            raise ValueError("A study window must end after it starts, on the same day.")
        return self


class Windows(BaseModel):
    model_config = ConfigDict(extra="forbid")
    windows: list[Window] = Field(max_length=21)

    @model_validator(mode="after")
    def _apart(self) -> Windows:
        for weekday in range(1, 8):
            spans = sorted(w.span for w in self.windows if weekday in w.weekdays)
            if any(left[1] > right[0] for left, right in zip(spans, spans[1:], strict=False)):
                raise ValueError("Study windows overlap on the same weekday.")
        return self


def load(conn: sqlite3.Connection) -> Windows:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return Windows(windows=[])
    try:
        return Windows.model_validate_json(row[0])
    except ValidationError:
        return Windows(windows=[])  # a preference, so an unreadable one only means "no clock times"


def save(conn: sqlite3.Connection, windows: Windows) -> Windows:
    if windows.windows:
        conn.execute(
            "insert into setting(key,value_json) values(?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (KEY, json.dumps(windows.model_dump())),
        )
    else:
        conn.execute("delete from setting where key=?", (KEY,))
    return windows


def mock_spans(conn: sqlite3.Connection, day: date) -> list[tuple[int, int]]:
    """Booked mocks and tests as minutes of this device-local day."""
    start = datetime.combine(day, time.min).astimezone(UTC)
    finish = datetime.combine(day + timedelta(days=1), time.min).astimezone(UTC)
    spans = []
    for event in mock_calendar.load(conn).items:
        try:
            first = datetime.fromisoformat(event.starts_utc)
            if first.utcoffset() is None:
                raise ValueError
            last = first + timedelta(minutes=event.duration_minutes)
        except (ValueError, OverflowError) as exc:
            raise mock_calendar.Conflict("Saved mock calendar contains an invalid time.") from exc
        if first < finish and last > start:
            left = 0 if first <= start else _local_minute(first)
            right = DAY_MINUTES if last >= finish else _local_minute(last)
            spans.append((left, right))
    return sorted(spans)


def _local_minute(at: datetime) -> int:
    local = at.astimezone()
    return local.hour * 60 + local.minute


def open_spans(
    windows: list[tuple[int, int]], busy: list[tuple[int, int]], not_before: int
) -> list[tuple[int, int]]:
    """Window time left after `not_before`, with busy time removed and touching windows joined."""
    joined: list[tuple[int, int]] = []
    for start, end in sorted(windows):
        if joined and start == joined[-1][1]:
            joined[-1] = (joined[-1][0], end)
        else:
            joined.append((start, end))
    free = [(max(start, not_before), end) for start, end in joined]
    for left, right in busy:
        free = [part for start, end in free for part in ((start, min(end, left)), (max(start, right), end))]
    return [(start, end) for start, end in free if start < end]


class DayClock:
    """Hands out consecutive minutes. Without windows it is one untimed stretch of free minutes."""

    def __init__(self, free_minutes: int, spans: list[tuple[int, int]] | None) -> None:
        self.timed = spans is not None
        self.budget = free_minutes
        self._spans = list(spans) if spans is not None else [(0, free_minutes)]

    @property
    def room(self) -> int:
        """Minutes that fit without a gap from the current position."""
        if not self._spans:
            return 0
        start, end = self._spans[0]
        return max(0, min(self.budget, end - start))

    def next_span(self) -> bool:
        if self._spans:
            self._spans.pop(0)
        return bool(self._spans)

    def seek(self, minutes: int) -> bool:
        """Move to the next stretch that can hold `minutes`; stay put when there is none."""
        if self.budget < minutes:
            return False
        for index, (start, end) in enumerate(self._spans):
            if end - start >= minutes:
                del self._spans[:index]
                return True
        return False

    def take(self, minutes: int) -> dict[str, str]:
        start, end = self._spans[0]
        self._spans[0] = (start + minutes, end)
        self.budget -= minutes
        if not self.timed:
            return {}
        return {"starts": clock_label(start), "ends": clock_label(start + minutes)}


def for_day(conn: sqlite3.Connection, free_minutes: int, clock_from: datetime) -> tuple[DayClock, list[str]]:
    """The day's layout from `clock_from` (device-local) and any note the owner needs."""
    windows = load(conn).windows
    if not windows:
        return DayClock(free_minutes, None), []
    day = clock_from.date()
    not_before = clock_from.hour * 60 + clock_from.minute + bool(clock_from.second or clock_from.microsecond)
    not_before = -(-not_before // START_STEP) * START_STEP
    notes = []
    try:
        busy = mock_spans(conn, day)
    except mock_calendar.Conflict:
        busy = []
        notes.append("Your mock calendar could not be read, so these times may clash with a booked mock.")
    today = [w.span for w in windows if day.isoweekday() in w.weekdays]
    spans = open_spans(today, busy, not_before)
    left = sum(end - start for start, end in spans)
    if not left:
        notes.append("No study window is left today. Change your study windows or plan tomorrow.")
    elif left < free_minutes:
        notes.append(f"Only {left} minutes are left in today's study windows.")
    if busy:
        notes.append("Blocks are placed around your booked mock.")
    return DayClock(free_minutes, spans), notes
