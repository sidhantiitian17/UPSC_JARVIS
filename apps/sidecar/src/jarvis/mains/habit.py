"""One suggested answer a day and how many days in a row an answer was written. No XP and no score."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.current_affairs.feeds import Source
from jarvis.db.migrate import transaction
from jarvis.mains import practice, question_bank, question_generator

SETTING = "mains_daily_v1"
RECENT_DAYS = 14
MAX_CANDIDATES = 2000
_ORIGIN_ORDER = {"official-pdf": 0, "owner": 1, "generated": 2}


class _Day(BaseModel):
    """What was suggested on one local day. A bank id, or a studied topic for a template."""

    model_config = ConfigDict(extra="forbid")
    day: date
    question_id: int | None = None
    node_id: str | None = None
    skipped_questions: list[int] = []
    skipped_nodes: list[str] = []


class HabitDay(BaseModel):
    day: date
    answers: int


class Habit(BaseModel):
    written_today: int
    days_in_a_row: int = Field(description="Ends today, or yesterday while today is still open")
    best_run: int
    days_written: int
    last_seven: list[HabitDay]


class Suggestion(BaseModel):
    token: str = Field(description="Send it back to start exactly this question")
    question_id: int | None = Field(description="Empty for a template that is not in the bank yet")
    prompt: str
    marks: practice.MARK_TARGET
    minutes: int
    target_words: int
    origin: practice.Origin
    topic: str
    paper: practice.Paper | None
    year: int | None
    reason: str


class DailyAnswer(BaseModel):
    day: date
    state: Literal["suggested", "writing", "done", "nothing"]
    suggestion: Suggestion | None
    active_attempt_id: int | None
    habit: Habit


class StartDaily(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(pattern=r"^[0-9a-f]{64}$")


def _local(now: datetime | None) -> datetime:
    return (now or datetime.now(UTC)).astimezone()


def habit(conn: sqlite3.Connection, now: datetime | None = None) -> Habit:
    today = _local(now).date()
    days: dict[date, int] = {}
    for row in conn.execute("select finished_ms from mains_attempt where status='submitted'"):
        if row["finished_ms"] < 0:
            continue
        try:
            day = datetime.fromtimestamp(row["finished_ms"] / 1000, UTC).astimezone().date()
        except (OverflowError, OSError, ValueError):
            continue  # a wrong device clock must not break the daily page for good
        if day <= today:  # future-dated answers count once that day arrives, like the streaks
            days[day] = days.get(day, 0) + 1
    best = run = 0
    previous: date | None = None
    for day in sorted(d for d in days if d <= today):
        run = run + 1 if previous is not None and day - previous == timedelta(days=1) else 1
        best, previous = max(best, run), day
    current = run if previous is not None and today - previous <= timedelta(days=1) else 0
    week = [today - timedelta(days=back) for back in range(6, -1, -1)]
    return Habit(
        written_today=days.get(today, 0),
        days_in_a_row=current,
        best_run=best,
        days_written=len(days),
        last_seven=[HabitDay(day=day, answers=days.get(day, 0)) for day in week],
    )


def _load(conn: sqlite3.Connection, today: date) -> _Day:
    row = conn.execute("select value_json from setting where key=?", (SETTING,)).fetchone()
    try:
        saved = _Day.model_validate_json(row[0]) if row else None
    except ValidationError:
        saved = None  # only a suggestion: a new one is made
    return saved if saved is not None and saved.day == today else _Day(day=today)


def _store(conn: sqlite3.Connection, saved: _Day) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING, saved.model_dump_json()),
    )


def _answered(conn: sqlite3.Connection) -> set[int]:
    rows = conn.execute(
        "select distinct json_extract(bank_source_json,'$.question_id') from mains_attempt "
        "where status='submitted' and bank_source_json is not null"
    )
    return {row[0] for row in rows}


def _pick(conn: sqlite3.Connection, saved: _Day, now: datetime) -> tuple[int | None, str | None]:
    topics = question_generator.studied(conn, {})
    since = (now - timedelta(days=RECENT_DAYS)).astimezone(UTC)
    recent = {
        name
        for t in topics
        if datetime.fromisoformat(t.last_studied) >= since
        for name in (t.node_id.casefold(), t.title.casefold())
    }
    used = _answered(conn) | set(saved.skipped_questions)
    rows = [
        row
        for row in conn.execute(
            "select id,topic_key,origin from mains_question order by id desc limit ?", (MAX_CANDIDATES,)
        )
        if row["id"] not in used
    ]
    if rows:
        best = min(
            rows,
            key=lambda r: (
                r["topic_key"] not in recent,
                _ORIGIN_ORDER[r["origin"]],
                hashlib.sha256(f"{saved.day}:{r['id']}".encode()).digest(),
            ),
        )
        return best["id"], None
    return None, next((t.node_id for t in topics if t.node_id not in saved.skipped_nodes), None)


def _token(*parts: object) -> str:
    return hashlib.sha256(json.dumps(parts, default=str).encode()).hexdigest()


def _bank_suggestion(conn: sqlite3.Connection, saved: _Day, question_id: int) -> Suggestion | None:
    try:
        question = question_bank.get_question(conn, question_id)
    except KeyError:
        return None
    seconds, words = practice.PRACTICE_TARGETS[question.marks]
    reason = {
        "official-pdf": "An official question you have not answered yet.",
        "owner": "From your own bank, not answered yet.",
        "generated": "A generated question from your bank, not answered yet.",
    }[question.origin]
    return Suggestion(
        token=_token(saved.day, question.id, question.revision),
        question_id=question.id,
        prompt=question.prompt,
        marks=question.marks,
        minutes=seconds // 60,
        target_words=words,
        origin=question.origin,
        topic=question.topic_title or question.topic,
        paper=question.paper,
        year=question.year,
        reason=reason,
    )


def _template_suggestion(conn: sqlite3.Connection, saved: _Day, node_id: str) -> Suggestion | None:
    row = conn.execute("select title from syllabus_node where id=?", (node_id,)).fetchone()
    if row is None:
        return None
    ordinal = saved.day.toordinal()
    marks: practice.MARK_TARGET = 10 if ordinal % 2 else 15
    directive = ("Discuss", "Analyse", "Evaluate")[ordinal % 3]
    prompt = question_generator.template(row["title"], directive)
    seconds, words = practice.PRACTICE_TARGETS[marks]
    return Suggestion(
        token=_token(saved.day, node_id, prompt, marks),
        question_id=None,
        prompt=prompt,
        marks=marks,
        minutes=seconds // 60,
        target_words=words,
        origin="generated",
        topic=row["title"],
        paper=None,
        year=None,
        reason="Generated from a topic you studied, because no unanswered bank question is left.",
    )


def _suggestion(conn: sqlite3.Connection, saved: _Day) -> Suggestion | None:
    if saved.question_id is not None:
        return _bank_suggestion(conn, saved, saved.question_id)
    return _template_suggestion(conn, saved, saved.node_id) if saved.node_id is not None else None


def _current(conn: sqlite3.Connection, now: datetime) -> tuple[_Day, Suggestion | None]:
    """Today's suggestion; a new one only when there is none or it no longer exists. Needs a transaction."""
    saved = _load(conn, now.date())
    found = _suggestion(conn, saved)
    if found is None:
        question_id, node_id = _pick(conn, saved, now)
        saved = saved.model_copy(update={"question_id": question_id, "node_id": node_id})
        found = _suggestion(conn, saved)
        if found is not None:
            _store(conn, saved)
    return saved, found


def today(conn: sqlite3.Connection, now: datetime | None = None) -> DailyAnswer:
    local = _local(now)
    counts = habit(conn, local)
    draft = conn.execute("select id from mains_attempt where status='draft'").fetchone()
    found = None
    if draft is not None:
        state = "writing"
    elif counts.written_today:
        state = "done"
    else:
        with transaction(conn):
            _, found = _current(conn, local)
        state = "suggested" if found is not None else "nothing"
    return DailyAnswer(
        day=local.date(),
        state=state,
        suggestion=found,
        active_attempt_id=draft["id"] if draft else None,
        habit=counts,
    )


def _exact(conn: sqlite3.Connection, now: datetime, token: str) -> tuple[_Day, Suggestion]:
    saved, found = _current(conn, now)
    if found is None or found.token != token:
        raise practice.PracticeConflict("Today's question changed. Look at the new one first.")
    return saved, found


def another(conn: sqlite3.Connection, body: StartDaily, now: datetime | None = None) -> DailyAnswer:
    local = _local(now)
    with transaction(conn):
        saved, found = _exact(conn, local, body.token)
        if found.question_id is not None:
            saved.skipped_questions.append(found.question_id)
        elif saved.node_id is not None:
            saved.skipped_nodes.append(saved.node_id)
        saved.question_id = saved.node_id = None
        if _pick(conn, saved, local) == (None, None):
            # Everything was passed over once, so start again from the first ones, but not with this one.
            saved.skipped_questions = saved.skipped_questions[-1:]
            saved.skipped_nodes = saved.skipped_nodes[-1:]
            if _pick(conn, saved, local) == (None, None):  # it is the only one there is
                saved.skipped_questions, saved.skipped_nodes = [], []
        _store(conn, saved)
    return today(conn, local)


def start(
    conn: sqlite3.Connection, sources: dict[str, Source], body: StartDaily, now: datetime | None = None
) -> practice.MainsAttemptOut:
    with transaction(conn):
        saved, found = _exact(conn, _local(now), body.token)
        if found.question_id is not None:
            question = question_bank.get_question(conn, found.question_id)
        else:
            assert saved.node_id is not None
            question = question_generator.save_in_transaction(
                conn,
                sources,
                question_generator.SaveIn(
                    node_id=saved.node_id,
                    marks=found.marks,
                    method="template",
                    prompt=found.prompt,
                    confirmed=True,
                ),
            )
            _store(conn, saved.model_copy(update={"question_id": question.id, "node_id": None}))
        return question_bank.practise_in_transaction(conn, question.id, question.revision)
