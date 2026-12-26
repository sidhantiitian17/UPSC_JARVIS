"""Today's plan, tomorrow's intention, the mock calendar and bad-day mode."""

from __future__ import annotations

import re

from pydantic import Field

from jarvis.brain.agent.registry import Action, ActionError, Closed, Context, Outcome, Registry, Risk
from jarvis.db.migrate import transaction
from jarvis.guards.service import set_bad_day
from jarvis.guards.service import status as guard_status
from jarvis.planner import intention, mock_calendar, topic_day
from jarvis.planner.service import (
    build_plan,
    commit_plan,
    planner_status,
    preview_plan,
    theme,
    weak_subjects,
)


class Hours(Closed):
    free_hours: float = Field(ge=1, le=16)
    weak_subject: str | None = Field(
        default=None,
        min_length=2,
        max_length=128,
        description="Only when the owner names a weak subject: its syllabus title, id or short name",
    )


class Empty(Closed):
    pass


class Tomorrow(Closed):
    subject: str = Field(min_length=2, max_length=128, description="Syllabus subject title or id")
    available_minutes: int = Field(ge=60, le=960, multiple_of=15)


class Mock(Closed):
    title: str = Field(min_length=1, max_length=120)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    duration_minutes: int = Field(default=120, ge=15, le=360)


class BadDay(Closed):
    active: bool


def _available(ctx: Context) -> None:
    if not ctx.state.planner_snapshot_available():
        raise ActionError("The planner is unavailable. Reopen the app.")


def _lines(plan: dict) -> list[str]:
    return [
        f"{b['minutes']} min {b['kind']}" + (f": {b['subject']}" if b["subject"] else "")
        for b in plan["blocks"]
    ] + plan.get("notes", [])


def _matching(ctx: Context, name: str) -> list[intention.SubjectOut]:
    subjects = intention.snapshot(ctx.conn, ctx.now).subjects
    words = re.findall(r"\w+", name.casefold())
    return [s for s in subjects if s.id == name] or [
        s for s in subjects if words and all(w in s.title.casefold() for w in words)
    ]


def _none_or_many(found: list[intention.SubjectOut]) -> ActionError:
    names = ", ".join(s.title for s in found[:6])
    return ActionError(
        f"Several subjects match: {names}." if found else "No syllabus subject matches that name."
    )


def _stated_weak(ctx: Context, args: Hours) -> str | None:
    if args.weak_subject is None:
        return None
    short = args.weak_subject.strip().casefold()
    found = [s for s in intention.snapshot(ctx.conn, ctx.now).subjects if theme(s.id) == short]
    found = found or _matching(ctx, args.weak_subject)
    # Prelims and Mains polity are one subject to the owner and to the plan.
    if len({theme(s.id) for s in found}) != 1:
        raise _none_or_many(found)
    return found[0].id


def _preview(ctx: Context, args: Hours) -> Outcome:
    _available(ctx)
    plan = build_plan(ctx.conn, args.free_hours, ctx.now, weak_subject=_stated_weak(ctx, args))
    return Outcome(f"Draft plan for {args.free_hours:g} hours", _lines(plan))


def _day(ctx: Context) -> str:
    return ctx.now.astimezone().date().isoformat()


def _raw(ctx: Context, key: str) -> str | None:
    row = ctx.conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return row[0] if row else None


def _replaces(ctx: Context, _: Hours) -> bool:
    return (
        ctx.state.planner_snapshot_available()
        and planner_status(ctx.conn, ctx.now)["committed_today"] is not None
    )


def _describe_commit(ctx: Context, args: Hours) -> str:
    _available(ctx)
    old = planner_status(ctx.conn, ctx.now)["committed_today"]
    if old is None:
        return f"Plan today for {args.free_hours:g} hours"
    return (
        f"Replace today's committed plan ({old['study_minutes']} study minutes) with a new one for "
        f"{args.free_hours:g} hours"
    )


def _commit(ctx: Context, args: Hours) -> Outcome:
    _available(ctx)
    key = f"plan:{_day(ctx)}"
    with transaction(ctx.conn):
        if topic_day.has_schedule(ctx.conn, ctx.now.astimezone().date()):
            raise ActionError("A confirmed topic schedule already covers today.")
        before = _raw(ctx, key)
        plan = preview_plan(ctx.conn, args.free_hours, ctx.now, weak_subject=_stated_weak(ctx, args))
        commit_plan(ctx.conn, plan, ctx.now)
        after = _raw(ctx, key)
    return Outcome(
        f"Committed today's plan for {args.free_hours:g} hours",
        _lines(plan),
        undo={"key": key, "before": before, "after": after} if before != after else None,
    )


def _uncommit(ctx: Context, saved: dict) -> Outcome:
    _available(ctx)
    with transaction(ctx.conn):
        if _raw(ctx, saved["key"]) != saved["after"]:
            raise ActionError("The plan changed since then, so it was left alone.")
        # A planned start may be bound to the plan being removed.
        from jarvis.planner.start_delay import invalidate

        invalidate(ctx.conn, saved["key"].removeprefix("plan:"))
        if saved["before"] is None:
            ctx.conn.execute("delete from setting where key=?", (saved["key"],))
        else:
            ctx.conn.execute("update setting set value_json=? where key=?", (saved["before"], saved["key"]))
    return Outcome("Earlier plan restored" if saved["before"] else "Today's plan removed")


def _show(ctx: Context, _: Empty) -> Outcome:
    _available(ctx)
    plan = planner_status(ctx.conn, ctx.now)["committed_today"]
    if plan is None:
        return Outcome("No plan is committed for today")
    return Outcome(f"Today's plan has {plan['study_minutes']} study minutes", _lines(plan))


def _weak(ctx: Context, _: Empty) -> Outcome:
    titles = {s.id: s.title for s in intention.snapshot(ctx.conn, ctx.now).subjects}
    rows = [(titles[s], pct) for s, pct in weak_subjects(ctx.conn) if s in titles][:8]
    if not rows:
        return Outcome("No recall history yet, so no weak subject can be named")
    return Outcome("Subjects with the lowest recall so far", [f"{t}: {p}% recalled" for t, p in rows])


def _tomorrow(ctx: Context, args: Tomorrow) -> Outcome:
    _available(ctx)
    with transaction(ctx.conn):
        now = intention.snapshot(ctx.conn, ctx.now)
        found = _matching(ctx, args.subject)
        if len(found) != 1:
            raise _none_or_many(found)
        saved = intention.save(
            ctx.conn,
            intention.SaveIntention(
                target_date=now.tomorrow_date,
                expected_revision=now.tomorrow.revision if now.tomorrow else None,
                available_minutes=args.available_minutes,
                subject_id=found[0].id,
            ),
            ctx.now,
        )
    before = now.tomorrow
    return Outcome(
        f"Tomorrow starts with {found[0].title}, {args.available_minutes} minutes",
        undo={
            "target_date": now.tomorrow_date,
            "revision": saved.tomorrow.revision,
            "before": before.model_dump(include={"available_minutes", "subject_id"}) if before else None,
        },
    )


def _undo_tomorrow(ctx: Context, saved: dict) -> Outcome:
    with transaction(ctx.conn):
        if saved["before"] is None:
            body = intention.ClearIntention(
                local_date=_day(ctx), target_date=saved["target_date"], expected_revision=saved["revision"]
            )
            intention.clear(ctx.conn, body, ctx.now)
        else:
            intention.save(
                ctx.conn,
                intention.SaveIntention(
                    target_date=saved["target_date"], expected_revision=saved["revision"], **saved["before"]
                ),
                ctx.now,
            )
    return Outcome("Tomorrow's intention put back")


def _mocks(ctx: Context, _: Empty) -> Outcome:
    items = mock_calendar.load(ctx.conn).items
    return Outcome(
        f"{len(items)} mock tests in the calendar",
        [f"{i.local_date} {i.local_time} {i.title} ({i.duration_minutes} min)" for i in items[-20:]],
    )


def _add_mock(ctx: Context, args: Mock) -> Outcome:
    offset = ctx.now.astimezone().strftime("%z")
    with transaction(ctx.conn):
        before = mock_calendar.load(ctx.conn)
        saved = mock_calendar.save(
            ctx.conn,
            mock_calendar.MockCalendarSave(
                title=args.title,
                kind="mock",
                local_date=args.date,
                local_time=args.time,
                utc_offset=f"{offset[:3]}:{offset[3:5]}",
                duration_minutes=args.duration_minutes,
                expected_revision=before.revision,
            ),
        )
    known = {i.id for i in before.items}
    event = next(i for i in saved.items if i.id not in known)
    return Outcome(
        f"Added a mock test on {args.date} at {args.time}", undo={"event": event.model_dump(mode="json")}
    )


def _remove_mock(ctx: Context, saved: dict) -> Outcome:
    with transaction(ctx.conn):
        now = mock_calendar.load(ctx.conn)
        if saved["event"] not in [i.model_dump(mode="json") for i in now.items]:
            raise ActionError("That calendar entry changed or is gone, so it was left alone.")
        body = mock_calendar.MockCalendarRemove(expected_revision=now.revision, confirmed=True)
        mock_calendar.remove(ctx.conn, saved["event"]["id"], body)
    return Outcome("Mock test removed from the calendar")


def _bad_day(ctx: Context, args: BadDay) -> Outcome:
    before = guard_status(ctx.conn, ctx.now)["bad_day"]["today_active"]
    set_bad_day(ctx.conn, args.active, ctx.now)
    return Outcome(
        "Bad-day mode is on for today: a smaller goal still counts"
        if args.active
        else "Bad-day mode is off for today",
        undo={"day": _day(ctx), "active": before} if before != args.active else None,
    )


def _undo_bad_day(ctx: Context, saved: dict) -> Outcome:
    if saved["day"] != _day(ctx):
        raise ActionError("Only today can be changed.")
    set_bad_day(ctx.conn, saved["active"], ctx.now)
    return Outcome("Bad-day mode put back")


def register(registry: Registry) -> None:
    for action in (
        Action(
            "plan.preview",
            "Draft a plan",
            "Show a draft plan for a number of free hours today, led by a weak subject the owner names.",
            Risk.READ,
            Hours,
            _preview,
            untrusted=True,
        ),
        Action(
            "plan.show",
            "Show today's plan",
            "The plan already committed for today.",
            Risk.READ,
            Empty,
            _show,
            untrusted=True,
        ),
        Action(
            "plan.commit_today",
            "Plan today",
            "Make and commit today's plan for a number of free hours. Replacing a committed plan waits "
            "for the owner's tap.",
            Risk.REVERSIBLE,
            Hours,
            _commit,
            describe=_describe_commit,
            undo=_uncommit,
            asks=_replaces,
        ),
        Action(
            "plan.weak_subjects",
            "Weak subjects",
            "Subjects with the lowest recall in the owner's results.",
            Risk.READ,
            Empty,
            _weak,
            untrusted=True,
        ),
        Action(
            "plan.set_tomorrow",
            "Set tomorrow's start",
            "Choose the first subject and minutes for tomorrow.",
            Risk.REVERSIBLE,
            Tomorrow,
            _tomorrow,
            undo=_undo_tomorrow,
        ),
        Action(
            "mock.list",
            "List mock tests",
            "Mock tests in the owner's calendar.",
            Risk.READ,
            Empty,
            _mocks,
            untrusted=True,
        ),
        Action(
            "mock.add",
            "Add a mock test",
            "Put a mock test in the calendar (local date and time).",
            Risk.REVERSIBLE,
            Mock,
            _add_mock,
            undo=_remove_mock,
        ),
        Action(
            "guard.bad_day",
            "Bad-day mode",
            "Turn today's smaller, streak-safe goal on or off.",
            Risk.REVERSIBLE,
            BadDay,
            _bad_day,
            undo=_undo_bad_day,
        ),
    ):
        registry.add(action)
