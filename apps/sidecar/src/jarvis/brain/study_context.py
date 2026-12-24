"""On-demand local metrics; the projection revision is NOT authority for source edits."""

from __future__ import annotations

import hashlib
import sqlite3
from datetime import date, datetime, time, timedelta

from pydantic import BaseModel, ConfigDict

from jarvis.gate.evidence import checked_pass
from jarvis.planner import topic_day


class DailyStudyFacts(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    ended_sessions: int
    source_checked_gate_passes: int
    review_ratings: int
    scored_pyq_attempts: int
    mains_submissions: int
    plan_committed: bool


class DailyStudyContext(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    local_date: date
    revision: str
    facts: DailyStudyFacts


def daily_context(conn: sqlite3.Connection, local_day: date) -> DailyStudyContext:
    """Exactly one SQLite statement/snapshot. Resolve each midnight independently for DST."""
    start, end = (datetime.combine(local_day + timedelta(days=n), time.min).astimezone() for n in (0, 1))
    bounds = ">= julianday(:start)"

    def within(column: str) -> str:
        return f"julianday({column}) {bounds} and julianday({column}) < julianday(:end)"

    row = conn.execute(
        f"""
        select
          (select count(*) from study_session where {within("ended_at")}) as ended_sessions,
          (select count(*) from gate_result g where {checked_pass("g")}
            and {within("finished_at")}) as source_checked_gate_passes,
          (select count(*) from review_log where {within("reviewed_at")}) as review_ratings,
          (select count(*) from pyq_practice_attempt where outcome in ('correct','incorrect')
            and {within("finished_at")}) as scored_pyq_attempts,
          (select count(*) from mains_attempt where status='submitted'
            and finished_ms>=:start_ms and finished_ms<:end_ms) as mains_submissions,
          exists(select 1 from setting where key=:plan) as plan_committed,
          (select value_json from setting where key=:topic_key
            and typeof(value_json)='text' and length(value_json)<=:topic_limit) as topic_schedule
        """,
        {
            "start": start.isoformat(),
            "end": end.isoformat(),
            "start_ms": int(start.timestamp() * 1000),
            "end_ms": int(end.timestamp() * 1000),
            "plan": f"plan:{local_day.isoformat()}",
            "topic_key": topic_day.KEY,
            "topic_limit": topic_day.MAX_SCHEDULE_CHARS,
        },
    ).fetchone()
    fields = dict(row)
    raw_schedule = fields.pop("topic_schedule")
    if not fields["plan_committed"] and raw_schedule is not None:
        try:
            fields["plan_committed"] = local_day.isoformat() in topic_day.parse_schedule(raw_schedule).plans
        except topic_day.Conflict:
            # Corrupt settings never prove an owner commitment. Do not leak contents.
            pass
    facts = DailyStudyFacts(**fields)
    payload = f"daily-v1:{local_day}:{facts.model_dump_json()}".encode()
    return DailyStudyContext(local_date=local_day, revision=hashlib.sha256(payload).hexdigest(), facts=facts)
