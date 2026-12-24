"""The owner's saved backward plan: saved from an exact preview, revised or withdrawn, read by the daily plan."""

from __future__ import annotations

import math
import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import uuid4

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool, ValidationError

from jarvis.coverage.service import coverage_nodes
from jarvis.gate.evidence import checked_pass
from jarvis.planner import long_range, topic_day

KEY = "planner_backward_plan_v1"
SPEED_DAYS = 90
MIN_SPEED_SESSIONS, MIN_SPEED_PAGES = 3, 10
MAX_TARGET_MINUTES = 100_000


class SaveBackwardPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request: long_range.LongRangeRequest
    preview_digest: long_range.Digest
    expected_revision: topic_day.Revision | None
    confirmed: StrictBool


class WithdrawBackwardPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: topic_day.Revision
    confirmed: StrictBool


class SavedPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: topic_day.Revision
    saved_at: AwareDatetime
    request: long_range.LongRangeRequest
    targets: list[long_range.TargetResult]
    days: dict[str, list[long_range.Allocation]] = Field(max_length=long_range.MAX_DAYS)
    total_requested_minutes: int
    total_allocated_minutes: int
    total_shortfall_minutes: int


class TodayTopic(BaseModel):
    node_id: str
    title: str
    subject_id: str | None
    subject: str | None
    minutes: int


class BackwardPlanView(BaseModel):
    state: Literal["none", "current", "needs_revision", "ended"]
    plan: SavedPlan | None
    today: list[TodayTopic]


class TodayShare(BaseModel):
    topics: list[TodayTopic]
    changed: int  # allotted topics whose syllabus entry is no longer the one the owner chose


class Estimate(BaseModel):
    node_id: str
    target_pages: int | None
    remaining_pages: float | None
    minutes: int | None


class Estimates(BaseModel):
    minutes_per_page: float | None
    sessions: int
    pages: int
    items: list[Estimate]


def load(conn: sqlite3.Connection) -> SavedPlan | None:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return None
    try:
        return SavedPlan.model_validate_json(row[0])
    except ValidationError as exc:
        raise long_range.Conflict(
            "The saved backward plan is unreadable. Clear it through Study history."
        ) from exc


def _current_ids(conn: sqlite3.Connection, plan: SavedPlan) -> set[str]:
    loaded = {
        r["node_id"]: r["lineage_sha256"]
        for r in conn.execute(
            "select a.node_id,a.lineage_sha256 from ontology_loaded_node a "
            "join syllabus_node n on n.id=a.node_id where n.reviewed=1"
        )
    }
    return {t.node_id for t in plan.request.targets if loaded.get(t.node_id) == t.lineage_sha256}


def _subject(conn: sqlite3.Connection, node_id: str) -> sqlite3.Row | None:
    return conn.execute(
        "with recursive up(id,parent_id,title,kind,depth) as ("
        "select id,parent_id,title,kind,0 from syllabus_node where id=? "
        "union all select n.id,n.parent_id,n.title,n.kind,up.depth+1 from syllabus_node n "
        "join up on n.id=up.parent_id where up.depth<32) "
        "select id,title from up where kind='subject' order by depth limit 1",
        (node_id,),
    ).fetchone()


def share(conn: sqlite3.Connection, plan: SavedPlan, day: date) -> TodayShare:
    current = _current_ids(conn, plan)
    titles = {t.node_id: t.title for t in plan.targets}
    allotted = plan.days.get(day.isoformat(), [])
    topics = []
    for item in allotted:
        if item.node_id not in current:
            continue
        subject = _subject(conn, item.node_id)
        topics.append(
            TodayTopic(
                node_id=item.node_id,
                title=titles.get(item.node_id, item.node_id),
                subject_id=subject["id"] if subject else None,
                subject=subject["title"] if subject else None,
                minutes=item.minutes,
            )
        )
    return TodayShare(topics=topics, changed=len(allotted) - len(topics))


def view(conn: sqlite3.Connection, today: date) -> BackwardPlanView:
    plan = load(conn)
    if plan is None:
        return BackwardPlanView(state="none", plan=None, today=[])
    if today >= plan.request.deadline_day:
        state = "ended"
    elif len(_current_ids(conn, plan)) != len(plan.request.targets):
        state = "needs_revision"
    else:
        state = "current"
    return BackwardPlanView(state=state, plan=plan, today=share(conn, plan, today).topics)


def _checked(conn: sqlite3.Connection, revision: str | None) -> None:
    saved = load(conn)
    if (saved.revision if saved else None) != revision:
        raise long_range.Conflict(
            "The saved backward plan changed. Reload it before replacing or withdrawing."
        )


def save(
    conn: sqlite3.Connection, body: SaveBackwardPlan, now: datetime, *, available: bool
) -> BackwardPlanView:
    if not body.confirmed:
        raise ValueError("Confirm saving this backward plan explicitly.")
    _checked(conn, body.expected_revision)
    draft = long_range.preview(conn, body.request, now, available=available)
    if draft.preview_digest != body.preview_digest:
        raise long_range.Conflict("The evidence behind this preview changed. Preview it again before saving.")
    plan = SavedPlan(
        revision=uuid4().hex,
        saved_at=now.astimezone(UTC),
        request=body.request,
        targets=draft.targets,
        days={d.day.isoformat(): d.allocations for d in draft.days if d.allocations},
        total_requested_minutes=draft.total_requested_minutes,
        total_allocated_minutes=draft.total_allocated_minutes,
        total_shortfall_minutes=draft.total_shortfall_minutes,
    )
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, plan.model_dump_json()),
    )
    return view(conn, now.astimezone().date())


def withdraw(conn: sqlite3.Connection, body: WithdrawBackwardPlan, now: datetime) -> BackwardPlanView:
    if not body.confirmed:
        raise ValueError("Confirm withdrawing the backward plan explicitly.")
    _checked(conn, body.expected_revision)
    conn.execute("delete from setting where key=?", (KEY,))
    return view(conn, now.astimezone().date())


def estimates(conn: sqlite3.Connection, now: datetime, *, available: bool) -> Estimates:
    """Remaining target pages times measured minutes per page; no number without enough evidence."""
    since = (now.astimezone(UTC) - timedelta(days=SPEED_DAYS)).isoformat()
    rows = conn.execute(
        "select s.focused_seconds as seconds, ce.page-cs.page+1 as pages from study_session s "
        "join gate_result g on g.session_id=s.id "
        "join chunk cs on cs.id=s.start_chunk_id join chunk ce on ce.id=s.end_chunk_id "
        f"where {checked_pass('g')} and s.status='done' and s.focused_seconds>0 and ce.page>=cs.page "
        "and julianday(g.finished_at)>=julianday(?) and julianday(g.finished_at)<=julianday(?)",
        (since, now.astimezone(UTC).isoformat()),
    ).fetchall()
    pages = sum(r["pages"] for r in rows)
    enough = len(rows) >= MIN_SPEED_SESSIONS and pages >= MIN_SPEED_PAGES
    pace = sum(r["seconds"] for r in rows) / 60 / pages if enough else None
    roster = long_range.eligible(conn, available=available)
    coverage = {n["id"]: n for n in coverage_nodes(conn, active_generation=roster.ontology_generation)}
    items = []
    for node in roster.nodes:
        seen = coverage.get(node.node_id)
        target = seen["target_pages"] if seen else None
        left = round(max(0.0, target - seen["verified_pages"]), 2) if target else None
        minutes = None
        if pace is not None and left:
            minutes = min(MAX_TARGET_MINUTES, max(1, math.ceil(round(left * pace, 6))))
        items.append(
            Estimate(node_id=node.node_id, target_pages=target, remaining_pages=left, minutes=minutes)
        )
    return Estimates(
        minutes_per_page=round(pace, 2) if pace is not None else None,
        sessions=len(rows),
        pages=pages,
        items=items,
    )


def privacy_count(conn: sqlite3.Connection) -> int:
    return int(conn.execute("select 1 from setting where key=?", (KEY,)).fetchone() is not None)


def privacy_clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (KEY,))
