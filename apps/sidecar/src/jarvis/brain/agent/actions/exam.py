"""The exam dates the owner confirmed, and the note that the form is filled."""

from __future__ import annotations

from jarvis.brain.agent.registry import Action, ActionError, Closed, Context, Outcome, Registry, Risk
from jarvis.planner import exam_calendar


class Empty(Closed):
    pass


def _dates(ctx: Context, _: Empty) -> Outcome:
    saved = exam_calendar.saved(ctx.conn)
    if saved is None:
        raise ActionError("The exam dates are not confirmed yet. Open Settings, Exam calendar.")
    lines = [
        f"Form: {saved.form_opens} to {saved.form_closes}"
        + (", marked as filled" if saved.form_done else ""),
        f"Prelims: {saved.prelims}",
        f"Mains begins: {saved.mains}",
    ]
    return Outcome(f"Exam dates for {saved.year}, as the owner confirmed them", lines)


def _done(ctx: Context, _: Empty) -> Outcome:
    before = exam_calendar.saved(ctx.conn)
    try:
        after = exam_calendar.set_form_done(ctx.conn, True)
    except exam_calendar.Conflict as error:
        raise ActionError(str(error)) from None
    return Outcome(
        f"Marked the {after.year} form as filled. No more reminders about it.",
        undo={"done": bool(before and before.form_done)},
    )


def _undo(ctx: Context, saved: dict) -> Outcome:
    exam_calendar.set_form_done(ctx.conn, saved["done"])
    return Outcome("The form is no longer marked as filled")


def register(registry: Registry) -> None:
    registry.add(
        Action(
            "exam.dates",
            "Exam dates",
            "Form dates, Prelims and Mains, as the owner confirmed them.",
            Risk.READ,
            Empty,
            _dates,
        )
    )
    registry.add(
        Action(
            "exam.form_done",
            "Form is filled",
            "Note that the owner has filled the exam form, so its reminders stop. It fills no form.",
            Risk.REVERSIBLE,
            Empty,
            _done,
            undo=_undo,
        )
    )
