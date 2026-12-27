"""Next week's plan: a proposal from records, kept only when the owner accepts exactly what was shown."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from statistics import median
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.insights.service import _verified_by_day
from jarvis.insights.week import WEAK, topic_scores
from jarvis.planner import backward_plan, last_sixty, long_range
from jarvis.planner.service import (
    MIN_STUDY_BLOCK,
    RECALL_MINUTES,
    _subject_titles,
    _untouched,
    recall_room,
    weak_subjects,
)
from jarvis.review.cycles import STAGE_DAYS, topic_recalls

KEY = "weekly_plan_v1"
DAYS = 7
SPEED_DAYS = 28
MIN_MINUTES, MAX_MINUTES, FIRST_MINUTES = 30, 600, 120
BLOCK = 50
MAX_WEAK, MAX_NEW = 4, 3

DailyMinutes = Annotated[int, Field(ge=MIN_MINUTES, le=MAX_MINUTES)]


class WeekPlanItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["recall", "exam_plan", "focus"]
    node_id: str
    title: str
    subject_id: str | None
    subject: str | None
    minutes: int = Field(ge=1, le=MAX_MINUTES)
    reason: str
    new: bool = False  # not studied before, so left out in the last 60 days


class WeekPlanDay(BaseModel):
    day: date
    items: list[WeekPlanItem]


class WeekProposal(BaseModel):
    daily_minutes: int
    from_real_speed: bool
    days: list[WeekPlanDay]
    digest: str


class AcceptedWeekPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    accepted_at: AwareDatetime
    digest: str
    daily_minutes: int
    first_day: date
    last_day: date
    days: dict[str, list[WeekPlanItem]] = Field(max_length=DAYS)


class PlanChanged(ValueError):
    pass


def usual_minutes(conn: sqlite3.Connection, today: date) -> int | None:
    """The middle verified day of the last four weeks, among the days with verified study."""
    by_day = _verified_by_day(conn, today)
    days = [60 * by_day.get(today - timedelta(days=i), 0.0) for i in range(SPEED_DAYS)]
    studied = [m for m in days if m > 0]
    if not studied:
        return None
    return min(MAX_MINUTES, max(MIN_MINUTES, 5 * round(median(studied) / 5)))


def _focus(conn: sqlite3.Connection, now: datetime) -> list[WeekPlanItem]:
    since = now.astimezone(UTC) - timedelta(days=SPEED_DAYS)
    weak = [s for s in topic_scores(conn, since, now.astimezone(UTC)) if s["percent"] < WEAK][:MAX_WEAK]
    items = [
        WeekPlanItem(
            kind="focus",
            node_id=s["node_id"],
            title=s["title"],
            subject_id=s["subject_id"],
            subject=s["subject"],
            minutes=BLOCK,
            reason=f"{s['right']} of {s['answers']} answers right in four weeks",
        )
        for s in weak
    ]
    titles = _subject_titles(conn)
    fresh = _untouched(conn, titles, {s for s, _ in weak_subjects(conn)})[:MAX_NEW]
    new = [
        WeekPlanItem(
            kind="focus",
            node_id=s,
            title=titles[s],
            subject_id=s,
            subject=titles[s],
            minutes=BLOCK,
            reason="not studied yet",
            new=True,
        )
        for s in fresh
    ]
    # Weak topics and new subjects take turns.
    mixed = []
    for i in range(max(len(items), len(new))):
        mixed += items[i : i + 1] + new[i : i + 1]
    if not mixed:
        mixed = [
            WeekPlanItem(
                kind="focus",
                node_id=s,
                title=titles[s],
                subject_id=s,
                subject=titles[s],
                minutes=BLOCK,
                reason=f"{pct}% recall so far",
            )
            for s, pct in weak_subjects(conn)[:MAX_WEAK]
            if s in titles
        ]
    return mixed


def _exam_items(conn: sqlite3.Connection, saved, day: date, left: int) -> list[WeekPlanItem]:  # noqa: ANN001
    out = []
    for topic in backward_plan.share(conn, saved, day).topics if saved else []:
        minutes = min(left, topic.minutes)
        if minutes < 1:
            break
        left -= minutes
        out.append(
            WeekPlanItem(
                kind="exam_plan",
                node_id=topic.node_id,
                title=topic.title,
                subject_id=topic.subject_id,
                subject=topic.subject,
                minutes=minutes,
                reason="from your exam plan",
            )
        )
    return out


def propose(conn: sqlite3.Connection, now: datetime, daily_minutes: int | None = None) -> WeekProposal:
    today = now.astimezone().date()
    usual = usual_minutes(conn, today)
    minutes = daily_minutes or usual or FIRST_MINUTES
    waiting = [
        {**t, "stage": t["recalls_done"]} for t in topic_recalls(conn, now) if t["due"]
    ]  # each planned recall is assumed done, so that the next one can follow
    try:
        exam = backward_plan.load(conn)
    except long_range.Conflict:
        exam = None
    focus = _focus(conn, now)
    turn = 0
    days = []
    for offset in range(1, DAYS + 1):
        day = today + timedelta(days=offset)
        items: list[WeekPlanItem] = []
        due = sorted(
            (t for t in waiting if t["due"] and t["due"] <= day), key=lambda t: (t["due"], t["title"])
        )
        for t in due[: recall_room(minutes)]:
            items.append(
                WeekPlanItem(
                    kind="recall",
                    **{k: t[k] for k in ("node_id", "title", "subject_id", "subject")},
                    minutes=RECALL_MINUTES,
                    reason=f"R{t['stage'] + 1} recall",
                )
            )
            t["stage"] += 1
            t["due"] = day + timedelta(days=STAGE_DAYS[t["stage"]]) if t["stage"] < len(STAGE_DAYS) else None
        left = minutes - sum(i.minutes for i in items)
        revising = last_sixty.snapshot(conn, day).active
        if not revising:
            items += _exam_items(conn, exam, day, left)
            left = minutes - sum(i.minutes for i in items)
        taken = {i.node_id for i in items if i.kind == "exam_plan"}
        choices = [f for f in focus if f.node_id not in taken and not (revising and f.new)]
        chosen: dict[str, WeekPlanItem] = {}
        while choices and left >= MIN_STUDY_BLOCK:
            block = left if left < BLOCK + MIN_STUDY_BLOCK else BLOCK
            pick = choices[turn % len(choices)]
            turn += 1
            old = chosen.get(pick.node_id)
            chosen[pick.node_id] = pick.model_copy(update={"minutes": block + (old.minutes if old else 0)})
            left -= block
        days.append(WeekPlanDay(day=day, items=items + list(chosen.values())))
    shown = {"minutes": minutes, "days": [d.model_dump(mode="json") for d in days]}
    return WeekProposal(
        daily_minutes=minutes,
        from_real_speed=daily_minutes is None and usual is not None,
        days=days,
        digest=hashlib.sha256(json.dumps(shown, sort_keys=True).encode()).hexdigest(),
    )


def load(conn: sqlite3.Connection) -> AcceptedWeekPlan | None:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return None
    try:
        return AcceptedWeekPlan.model_validate_json(row[0])
    except ValidationError:
        return None  # an unreadable plan plans nothing; accepting or removing replaces it


def accept(conn: sqlite3.Connection, now: datetime, daily_minutes: int, digest: str) -> AcceptedWeekPlan:
    plan = propose(conn, now, daily_minutes)
    if plan.digest != digest:
        raise PlanChanged("Your study records changed since this plan was shown. Look at the new plan first.")
    saved = AcceptedWeekPlan(
        accepted_at=now.astimezone(UTC),
        digest=digest,
        daily_minutes=daily_minutes,
        first_day=plan.days[0].day,
        last_day=plan.days[-1].day,
        # Recalls and the exam plan reach the daily plan from their own, newer records.
        days={d.day.isoformat(): [i for i in d.items if i.kind == "focus"] for d in plan.days},
    )
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, saved.model_dump_json()),
    )
    return saved


def for_day(conn: sqlite3.Connection, day: date, *, revising: bool, skip: set[str]) -> list[WeekPlanItem]:
    """The accepted focus topics of a day that still exist in the syllabus."""
    saved = load(conn)
    out = []
    for item in saved.days.get(day.isoformat(), []) if saved else []:
        if item.node_id in skip or (revising and item.new):
            continue
        if conn.execute("select 1 from syllabus_node where id=?", (item.node_id,)).fetchone():
            out.append(item)
    return out


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (KEY,))
