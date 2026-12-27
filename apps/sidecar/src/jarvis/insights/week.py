"""The week in facts: every sentence is written here from counted records (weekly-brain-review.feature)."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta

from pydantic import BaseModel

from jarvis.gate.evidence import checked_pass
from jarvis.insights.service import _claimed_by_day, _verified_by_day
from jarvis.planner.service import CATCH_UP_THRESHOLD, day_commitment
from jarvis.review.cycles import session_topics, topic_index, topic_recalls
from jarvis.review.weekly import weekly_summary

DAYS = 7
MIN_ANSWERS = 5
STRONG, WEAK = 80, 70
MIN_UNVERIFIED = 30  # minutes of claimed study without a passed check worth naming


class WeekFact(BaseModel):
    key: str
    text: str


class Facts(BaseModel):
    first_date: date
    last_date: date
    has_data: bool
    message: str | None
    went_well: list[WeekFact]
    did_not: list[WeekFact]


def _n(count: int, one: str, many: str | None = None) -> str:
    return f"{count} {one if count == 1 else many or one + 's'}"


def local_midnight(day: date) -> datetime:
    return datetime.combine(day, time.min).astimezone(UTC)


def topic_scores(conn: sqlite3.Connection, since: datetime, until: datetime) -> list[dict]:
    """Recall-check answers per topic in a time window, lowest share first, without topics of few answers."""
    index = topic_index(conn)
    sessions = session_topics(conn, index)
    total: dict[str, int] = defaultdict(int)
    right: dict[str, int] = defaultdict(int)
    for r in conn.execute(
        "select a.session_id,a.correct from attempt a where a.session_id is not null "
        "and julianday(a.answered_at)>=julianday(?) and julianday(a.answered_at)<=julianday(?)",
        (since.isoformat(), until.isoformat()),
    ):
        for topic in sessions.get(r["session_id"], ()):
            total[topic] += 1
            right[topic] += r["correct"]
    rows = [
        {**index[t], "answers": total[t], "right": right[t], "percent": round(100 * right[t] / total[t])}
        for t in total
        if total[t] >= MIN_ANSWERS
    ]
    return sorted(rows, key=lambda r: (r["percent"], -r["answers"], r["title"], r["node_id"]))


def _checks(conn: sqlite3.Connection, since: datetime, until: datetime) -> tuple[int, int, int]:
    row = conn.execute(
        f"select coalesce(sum({checked_pass('g')}),0), coalesce(sum(g.passed=0 and g.skipped=0),0), "
        "coalesce(sum(g.skipped=1),0) from gate_result g "
        "where julianday(g.finished_at)>=julianday(?) and julianday(g.finished_at)<=julianday(?)",
        (since.isoformat(), until.isoformat()),
    ).fetchone()
    return row[0], row[1], row[2]


def week_facts(conn: sqlite3.Connection, now: datetime) -> Facts:
    at = now.astimezone(UTC)
    today = now.astimezone().date()
    week = [today - timedelta(days=i) for i in range(DAYS - 1, -1, -1)]
    since = local_midnight(week[0])
    verified, claimed = _verified_by_day(conn, today), _claimed_by_day(conn, today)

    def minutes(source: dict[date, float], days: list[date]) -> int:
        return round(60 * sum(source.get(d, 0.0) for d in days))

    done, focused = minutes(verified, week), minutes(claimed, week)
    before = minutes(verified, [d - timedelta(days=DAYS) for d in week])
    studied = sum(verified.get(d, 0) > 0 for d in week)
    passed, failed, skipped = _checks(conn, since, at)
    reviews = weekly_summary(conn, now)
    scores = topic_scores(conn, since, at)
    recalls = topic_recalls(conn, now)
    kept_recalls = sum(day in week for t in recalls for day in t["done_on"])
    late_recalls = sum(t["days_overdue"] > 0 for t in recalls)

    committed = {d: day_commitment(conn, d) for d in week[:-1]}  # today is not over yet
    planned = {d: int(c["study_minutes"]) for d, c in committed.items() if c and c.get("study_minutes")}
    kept = sum(60 * verified.get(d, 0) >= CATCH_UP_THRESHOLD * goal for d, goal in planned.items())

    good: list[WeekFact] = []
    bad: list[WeekFact] = []

    def say(where: list[WeekFact], key: str, text: str) -> None:
        where.append(WeekFact(key=key, text=text))

    if done:
        say(good, "verified", f"You verified {done} minutes of study on {_n(studied, 'day')}.")
    elif focused:
        say(bad, "verified", f"You studied for {focused} minutes, but none of it has a passed check yet.")
    if before and done > before:
        say(good, "change", f"That is {done - before} minutes more than the {before} of the week before.")
    elif before and done < before:
        say(bad, "change", f"That is {before - done} minutes less than the {before} of the week before.")
    if done and focused - done >= MIN_UNVERIFIED:
        say(bad, "unverified", f"{focused - done} of {focused} studied minutes have no passed check.")
    if passed:
        say(good, "checks", f"{_n(passed, 'recall check')} passed.")
    if failed:
        say(bad, "failed", f"{_n(failed, 'recall check')} did not pass.")
    if skipped:
        say(bad, "skipped", f"{_n(skipped, 'recall check')} {'was' if skipped == 1 else 'were'} skipped.")
    if kept:
        say(good, "plan", f"You kept your plan on {kept} of {_n(len(planned), 'planned day')}.")
    if len(planned) > kept:
        missed = len(planned) - kept
        say(bad, "plan", f"{missed} of {_n(len(planned), 'planned day')} fell short of the plan.")
    if rated := reviews["logged_updates"]:
        fine = reviews["non_again_ratings"]
        if fine:
            say(good, "cards", f"{fine} of {_n(rated, 'card rating')} were Hard, Good or Easy.")
        if again := reviews["again_or_lapse"]:
            say(bad, "cards", f"{again} of {_n(rated, 'card rating')} were Again.")
    if overdue := reviews["queue"]["overdue"]:
        say(bad, "overdue_cards", f"{_n(overdue, 'card')} from earlier days still waiting for review.")
    if kept_recalls:
        say(good, "recalls", f"{_n(kept_recalls, 'topic recall')} done.")
    if late_recalls:
        say(bad, "late_recalls", f"{_n(late_recalls, 'topic recall')} overdue.")
    if scores and scores[-1]["percent"] >= STRONG:
        s = scores[-1]
        say(
            good, "strongest", f"Strongest topic: {s['title']}, {s['right']} of {s['answers']} answers right."
        )
    if scores and scores[0]["percent"] < WEAK:
        s = scores[0]
        say(bad, "weakest", f"Weakest topic: {s['title']}, {s['right']} of {s['answers']} answers right.")

    has_data = bool(focused or done or passed or failed or skipped or rated or scores)
    if not has_data:
        good, bad = [], []
    return Facts(
        first_date=week[0],
        last_date=today,
        has_data=has_data,
        message=None
        if has_data
        else "No study is recorded for these seven days. That is fine: next week can start small.",
        went_well=good,
        did_not=bad,
    )
