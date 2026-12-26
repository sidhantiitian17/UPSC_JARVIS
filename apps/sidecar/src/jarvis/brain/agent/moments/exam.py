"""Form dates, the day before Prelims, and silence on exam days. Only from dates the owner confirmed."""

from __future__ import annotations

from datetime import date, timedelta

from jarvis.brain.agent.moments import Button, Found, Here
from jarvis.planner import exam_calendar

KIND = "exam"
RANK = 10
ALWAYS = True  # a missed form costs a year; the owner turns these off in Settings, not by dismissing

MAINS_SPAN = timedelta(days=10)  # its papers are spread over days that the calendar does not name
ASK_AGAIN = timedelta(days=7)
ASK_TIMES = 3


def _day(value: date) -> str:
    return f"{value.day} {value:%B}"


def quiet(here: Here) -> bool:
    saved = exam_calendar.saved(here.conn)
    if saved is None or not saved.reminders:
        return False
    return here.day == saved.prelims or saved.mains <= here.day <= saved.mains + MAINS_SPAN


def look(here: Here) -> Found | None:
    saved = exam_calendar.saved(here.conn)
    if saved is None:
        return _ask_to_confirm(here)
    if not saved.reminders:
        return None
    today, year = here.day, saved.year
    done = Button("exam.form_done", {}, here.tell("exam.done"), tap=True)
    if saved.form_opens <= today <= saved.form_closes and not saved.form_done:
        left = (saved.form_closes - today).days
        phase = "last" if left == 0 else "near" if left <= 3 else "soon" if left <= 7 else "opens"
        text = here.tell(f"exam.{phase}", year=year, date=_day(saved.form_closes), days=left)
        return _once(here, phase, text, done, every_day=phase == "last")
    if today == saved.prelims - timedelta(days=1):
        return _once(here, "eve", here.tell("exam.eve"))
    if saved.prelims < today < saved.mains:
        days = (saved.mains - today).days
        text = here.tell("exam.after", date=_day(saved.mains), days=days)
        move = Button(
            "settings.update",
            {"exam_date": saved.mains.isoformat()},
            here.tell("exam.to_mains"),
            tap=True,
        )
        return _once(here, "after", text, move)
    return None


def _once(here: Here, phase: str, text: str, *buttons: Button, every_day: bool = False) -> Found | None:
    if not every_day and phase in exam_calendar.said(here.conn):
        return None
    return Found(
        text=text,
        why=here.tell("exam.why"),
        buttons=buttons,
        detail=phase,
        claimed=lambda conn: exam_calendar.mark_said(conn, phase, here.day),
    )


def _ask_to_confirm(here: Here) -> Found | None:
    official = exam_calendar.official(here.day)
    asked = exam_calendar.said(here.conn).get("confirm", [])
    if official is None or len(asked) >= ASK_TIMES:
        return None
    if asked and asked[-1] > (here.day - ASK_AGAIN).isoformat():
        return None
    return Found(
        text=here.tell("exam.confirm", year=official.year, date=_day(official.form_opens)),
        why=here.tell("exam.confirm_why"),
        buttons=(Button("app.navigate", {"screen": "settings"}, here.tell("exam.see")),),
        detail="confirm",
        claimed=lambda conn: exam_calendar.mark_said(conn, "confirm", here.day),
    )
