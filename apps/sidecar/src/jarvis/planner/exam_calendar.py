"""The exam cycle the owner is preparing for: form dates, Prelims and Mains.

The dates come from UPSC's own yearly calendar and are only a suggestion until the owner confirms or corrects
them. Nothing here is fetched, and nothing reminds the owner before that.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime
from typing import Annotated, Literal

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    ValidationError,
    model_validator,
)

from jarvis.db.migrate import transaction

KEY = "exam_calendar_v1"
SAID_KEY = "exam_calendar_said_v1"


class Conflict(ValueError):
    pass


class Dates(BaseModel):
    model_config = ConfigDict(extra="forbid")
    year: int = Field(ge=2026, le=2100)
    form_opens: date
    form_closes: date
    prelims: date
    mains: date

    @model_validator(mode="after")
    def in_order(self):
        if not self.form_opens <= self.form_closes < self.prelims < self.mains:
            raise ValueError("The dates must be in order: form opens, form closes, Prelims, Mains.")
        if self.prelims.year != self.year:
            raise ValueError("Prelims must be in the exam year.")
        return self


class Official(Dates):
    source: str
    as_on: date


# Copied by hand from the PDF named in `source`; UPSC says that these dates can change.
OFFICIAL = (
    Official(
        year=2027,
        form_opens=date(2027, 1, 13),
        form_closes=date(2027, 2, 2),
        prelims=date(2027, 5, 23),
        mains=date(2027, 8, 20),
        source="https://upsc.gov.in/uploads/2026/06/Calendar-Year-2027-Engl-200526.pdf",
        as_on=date(2026, 5, 20),
    ),
)


class Saved(Dates):
    reminders: bool = True
    form_done: bool = False
    confirmed_at: AwareDatetime


def _only_true(value: object) -> object:
    if value is not True:
        raise ValueError("Confirm the dates first.")
    return value


class SaveIn(Dates):
    reminders: bool
    confirmed: Annotated[Literal[True], BeforeValidator(_only_true)]
    use_as_exam_date: bool = False


class ExamCalendarOut(BaseModel):
    official: Official | None
    saved: Saved | None
    exam_date: date | None = Field(description="The date the planner uses, from Settings")


def _read(conn: sqlite3.Connection, key: str) -> object:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    try:
        return json.loads(row[0]) if row else None
    except (TypeError, ValueError):
        return None


def _put(conn: sqlite3.Connection, key: str, value: object) -> None:
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, json.dumps(value)),
    )


def official(today: date) -> Official | None:
    """The next cycle whose Prelims is still ahead."""
    return next((o for o in OFFICIAL if o.prelims >= today), None)


def saved(conn: sqlite3.Connection) -> Saved | None:
    try:
        return Saved.model_validate(_read(conn, KEY))
    except ValidationError:
        return None  # unreadable dates are no dates


def snapshot(conn: sqlite3.Connection, today: date) -> ExamCalendarOut:
    try:
        exam = date.fromisoformat(_read(conn, "exam_date"))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        exam = None
    return ExamCalendarOut(official=official(today), saved=saved(conn), exam_date=exam)


def save(conn: sqlite3.Connection, body: SaveIn, now: datetime) -> None:
    with transaction(conn):
        before = saved(conn)
        same_form = before is not None and before.year == body.year
        kept = Saved(
            **body.model_dump(include=set(Dates.model_fields)),
            reminders=body.reminders,
            form_done=bool(same_form and before.form_done),
            confirmed_at=now.astimezone(UTC),
        )
        _put(conn, KEY, kept.model_dump(mode="json"))
        if before is None or Dates(**before.model_dump(include=set(Dates.model_fields))) != Dates(
            **body.model_dump(include=set(Dates.model_fields))
        ):
            conn.execute("delete from setting where key=?", (SAID_KEY,))  # new dates, new reminders
        if body.use_as_exam_date:
            _put(conn, "exam_date", body.prelims.isoformat())


def set_form_done(conn: sqlite3.Connection, done: bool) -> Saved:
    with transaction(conn):
        current = saved(conn)
        if current is None:
            raise Conflict("Confirm the exam dates first.")
        current = current.model_copy(update={"form_done": done})
        _put(conn, KEY, current.model_dump(mode="json"))
        return current


def forget(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key in (?,?)", (KEY, SAID_KEY))


def said(conn: sqlite3.Connection) -> dict[str, list[str]]:
    """Days on which each reminder was shown."""
    value = _read(conn, SAID_KEY)
    if not isinstance(value, dict):
        return {}
    return {k: [str(d) for d in v] for k, v in value.items() if isinstance(v, list)}


def mark_said(conn: sqlite3.Connection, what: str, day: date) -> None:
    now = said(conn)
    now[what] = [*now.get(what, []), day.isoformat()][-10:]
    _put(conn, SAID_KEY, now)
