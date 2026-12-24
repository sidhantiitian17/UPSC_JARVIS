"""Safe preferences, private-data deletion and requests to change the app's own code."""

from __future__ import annotations

import json
from datetime import date
from typing import Literal

from pydantic import Field, field_validator, model_validator

from jarvis.brain.agent.registry import Action, ActionError, Closed, Context, Outcome, Registry, Risk
from jarvis.db.migrate import transaction
from jarvis.privacy.service import summary as privacy_summary

Clock = r"^([01]\d|2[0-3]):[0-5]\d$"


class Preferences(Closed):
    """Study preferences only. Folders, keys, AI setup and monitoring stay in Settings."""

    focus_minutes: int | None = Field(default=None, ge=5, le=180)
    break_minutes: int | None = Field(default=None, ge=1, le=60)
    review_daily_limit: int | None = Field(default=None, ge=5, le=200)
    daily_goal_minutes: int | None = Field(default=None, ge=10, le=600)
    bad_day_goal_minutes: int | None = Field(default=None, ge=5, le=300)
    sleep_guard_enabled: bool | None = None
    sleep_start: str | None = Field(default=None, pattern=Clock)
    sleep_end: str | None = Field(default=None, pattern=Clock)
    exam_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    pet_mode: Literal["coach", "strict", "silent"] | None = None

    @field_validator("exam_date")
    @classmethod
    def real_date(cls, value: str | None) -> str | None:
        if value is not None:
            date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def something(self):
        if not self.model_dump(exclude_none=True):
            raise ValueError("Choose at least one preference.")
        return self


class Delete(Closed):
    category: Literal[
        "library",
        "study_history",
        "mains_practice",
        "mains_questions",
        "opinion_bank",
        "review",
        "ai_cache",
        "focus",
        "current_affairs",
        "external_mocks",
    ]


class ChangeRequest(Closed):
    requirement: str = Field(min_length=5, max_length=2000)


def _raw(ctx: Context, key: str) -> str | None:
    row = ctx.conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return row[0] if row else None


def _write(ctx: Context, key: str, value: str | None) -> None:
    if value is None:
        ctx.conn.execute("delete from setting where key=?", (key,))
        return
    ctx.conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, value),
    )


def _set(ctx: Context, args: Preferences) -> Outcome:
    after = {key: json.dumps(value) for key, value in args.model_dump(exclude_none=True).items()}
    with transaction(ctx.conn):
        before = {key: _raw(ctx, key) for key in after}
        for key, value in after.items():
            _write(ctx, key, value)
    words = ", ".join(f"{k.replace('_', ' ')} to {json.loads(v)}" for k, v in after.items())
    return Outcome(f"Changed {words}", undo={"before": before, "after": after})


def _unset(ctx: Context, saved: dict) -> Outcome:
    with transaction(ctx.conn):
        if any(_raw(ctx, key) != value for key, value in saved["after"].items()):
            raise ActionError("Those settings changed since then, so they were left alone.")
        for key, value in saved["before"].items():
            _write(ctx, key, value)
    return Outcome("Earlier settings restored")


def _describe_delete(ctx: Context, args: Delete) -> str:
    row = next(
        c for c in privacy_summary(ctx.conn, None, None, None)["categories"] if c["id"] == args.category
    )
    return f"Permanently delete “{row['title']}” ({row['count']} records). {row['warning']}"


def _delete(ctx: Context, args: Delete) -> Outcome:
    from jarvis.routers.privacy import delete_private_category

    delete_private_category(ctx.state, args.category)
    return Outcome(f"Deleted the {args.category.replace('_', ' ')} category")


def _describe_change(_: Context, args: ChangeRequest) -> str:
    return f"Save this request to change the app's own code: “{args.requirement}”"


def _request_change(_: Context, args: ChangeRequest) -> Outcome:
    # The coding agent integration replaces this handler. Until then nothing may claim that code changed.
    return Outcome(
        "Request noted. No coding tool is connected yet, so the app was not changed.", [args.requirement]
    )


def register(registry: Registry) -> None:
    for action in (
        Action(
            "settings.update",
            "Change study settings",
            "Timer lengths, goals, review limit, sleep guard, exam date, pet.",
            Risk.REVERSIBLE,
            Preferences,
            _set,
            undo=_unset,
        ),
        Action(
            "data.delete",
            "Delete private data",
            "Permanently delete one category of the owner's saved data.",
            Risk.CONFIRM,
            Delete,
            _delete,
            describe=_describe_delete,
        ),
        Action(
            "app.request_change",
            "Request an app change",
            "Ask for a new feature or a change in the app's code.",
            Risk.CONFIRM,
            ChangeRequest,
            _request_change,
            describe=_describe_change,
        ),
    ):
        registry.add(action)
