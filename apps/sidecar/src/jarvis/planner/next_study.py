"""Aaj kya padhun: one small next-study list joined from existing signals.

Join only, no rebuild: M1.4 direction drift (``jarvis.pyq.trends.drift``,
topic/micro-theme levels land with the group-C branch), M5.4 forgetting
risk (``jarvis.review.risk.risk_snapshot``), M1.5 reverse-tracking (owner
current-affairs links whose static base has weak verified coverage, the
same evidence rule as the digest's read-first gaps) and M2.7 source
budget (accepted document links per node). Exam-date proximity reweights
the ranking. The weak-prerequisite graph is deliberately absent; it
exists in Smriti-Sarthi.

Reading is pure. Approving records only the approval in ``setting``; the
committed planner plan is never touched, here or anywhere else in this
module. AI/word suggestions are not evidence: unlinked headlines and
unaccepted document-topic suggestions never produce a suggestion.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.coverage.service import distinct_scope_coverage
from jarvis.planner.last_sixty import ist_today
from jarvis.planner.last_sixty import snapshot as last_sixty_snapshot
from jarvis.pyq.trends import drift
from jarvis.review.risk import risk_snapshot

MAX_SUGGESTIONS = 5
SOURCE_BUDGET = 3  # M2.7: warn above three accepted sources per topic
CA_WINDOW_DAYS = 7
WEAK_PERCENT = 30  # mirrors digest WEAK_PERCENT for static-behind-news
MAX_CA_NODES_CHECKED = 20
APPROVAL_PREFIX = "next_study_approved_v1:"
# Owner-confirmed CA links; mirrors jarvis.current_affairs.related constants
# without importing that module's write paths into the planner.
_CA_SRC_TYPE = "current_affairs"
_CA_LINK_KIND = "owner-related"

Kind = Literal[
    "forgetting_risk",
    "static_behind_news",
    "drift_under_served",
    "drift_heavily_studied",
    "source_budget",
]
_KIND_ORDER: dict[str, int] = {
    "forgetting_risk": 0,
    "static_behind_news": 1,
    "drift_under_served": 2,
    "drift_heavily_studied": 3,
    "source_budget": 4,
}


class Conflict(ValueError):
    """The approval no longer matches today's offered list."""


class Suggestion(BaseModel):
    id: str
    kind: Kind
    node_id: str
    title: str
    action: str
    reason: str
    data: dict[str, float | int | str | bool | None]
    detail: list[str] = []
    also: list[Kind] = []  # other signals on the same node, folded into this row
    score: float
    approved: bool = False


class Signal(BaseModel):
    kind: Literal["drift", "forgetting_risk", "static_behind_news", "source_budget"]
    enough_data: bool
    found: int
    note: str


class NextStudyOut(BaseModel):
    date: date
    exam_date: date | None
    days_left: int | None
    mode: Literal["last_60", "normal", "no_exam_date", "exam_passed"]
    suggestions: list[Suggestion]
    signals: list[Signal]
    plan_hash: str  # hash of today's committed plan (or its absence) at read time
    planner_changed: bool = False
    note: str = (
        "Sirf sujhaav hai; planner apne aap nahi badlega. "
        "Approve karne par sirf approval save hota hai, committed plan waisa hi rehta hai."
    )


class ApproveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    date: date
    suggestion_ids: list[str] = Field(max_length=MAX_SUGGESTIONS)
    plan_hash: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


def _weights(days_left: int | None) -> dict[str, float]:
    """Exam proximity: revision first near the exam, direction early on."""
    if days_left is not None and 0 <= days_left <= 60:
        return {
            "forgetting_risk": 1.6,
            "static_behind_news": 1.1,
            "drift_under_served": 0.8,
            "drift_heavily_studied": 0.6,
            "source_budget": 0.4,
        }
    if days_left is not None and days_left > 180:
        return {
            "forgetting_risk": 1.0,
            "static_behind_news": 1.2,
            "drift_under_served": 1.3,
            "drift_heavily_studied": 1.0,
            "source_budget": 0.9,
        }
    return {
        "forgetting_risk": 1.2,
        "static_behind_news": 1.1,
        "drift_under_served": 1.0,
        "drift_heavily_studied": 0.8,
        "source_budget": 0.7,
    }


def _forgetting(conn: sqlite3.Connection, now: datetime, weight: float) -> tuple[list[Suggestion], Signal]:
    risk = risk_snapshot(conn, now)
    out = []
    for group in risk["groups"]:
        if group["node_id"] is None or group["below_target"] <= 0:
            continue
        mean = group["mean_retrievability"]
        base = 40 + 4 * group["below_target"] + 2 * group["due_now"]
        if mean is not None:
            base += round(30 * max(0.0, risk["target_retention"] - mean), 2)
        mean_text = f"{round(mean * 100)}%" if mean is not None else "unknown"
        out.append(
            Suggestion(
                id=f"forgetting_risk:{group['node_id']}",
                kind="forgetting_risk",
                node_id=group["node_id"],
                title=group["title"],
                action="revise",
                reason=(
                    f"{group['title']} bhoolne ke risk mein hai: {group['below_target']} cards "
                    f"target se neeche, {group['due_now']} abhi due. Pehle ye revise karo."
                ),
                data={
                    "cards": group["cards"],
                    "modeled": group["modeled"],
                    "unknown": group["unknown"],
                    "due_now": group["due_now"],
                    "below_target": group["below_target"],
                    "mean_retrievability_pct": round(mean * 100) if mean is not None else None,
                    "target_retention_pct": round(risk["target_retention"] * 100),
                    "mean_retrievability_text": mean_text,
                },
                score=round(base * weight, 2),
            )
        )
    signal = Signal(
        kind="forgetting_risk",
        enough_data=risk["total_cards"] > 0,
        found=len(out),
        note=(
            "FSRS retrievability estimate hai, syllabus mastery nahi."
            if risk["total_cards"]
            else "Abhi koi eligible review card nahi hai, isliye forgetting signal khaali hai."
        ),
    )
    return out, signal


def _drift(
    conn: sqlite3.Connection, now: datetime, roster, weights: dict[str, float]
) -> tuple[list[Suggestion], Signal]:
    result = drift(conn, now, roster=roster)
    out = []
    for alert in result["alerts"]:
        title = next(
            (row["title"] for row in result["rows"] if row["subject_id"] == alert["subject_id"]),
            alert["subject_id"],
        )
        if alert["kind"] == "under_served":
            kind: Kind = "drift_under_served"
            action = "study"
            reason = (
                f"{title} high-yield hai par time kam mil raha hai: PYQ sample mein "
                f"{alert['weight_share_pct']}%, pichhle 28 din ke checked time mein "
                f"{alert['time_share_pct']}%. Aaj isko ek block do."
            )
            base = 30 + (alert["weight_share_pct"] - alert["time_share_pct"])
        else:
            kind = "drift_heavily_studied"
            action = "rebalance"
            reason = (
                f"{title} par time zyada ja raha hai: checked time ka {alert['time_share_pct']}%, "
                f"PYQ sample mein {alert['weight_share_pct']}%. Aaj isko rok kar high-yield ko jagah do."
            )
            base = 20 + (alert["time_share_pct"] - alert["weight_share_pct"]) / 2
        out.append(
            Suggestion(
                id=f"{kind}:{alert['subject_id']}",
                kind=kind,
                node_id=alert["subject_id"],
                title=title,
                action=action,
                reason=reason,
                data={
                    "weight_share_pct": alert["weight_share_pct"],
                    "time_share_pct": alert["time_share_pct"],
                    "window_days": 28,
                },
                score=round(base * weights[kind], 2),
            )
        )
    signal = Signal(
        kind="drift",
        enough_data=bool(result["enough_data"]),
        found=len(out),
        note=result["message"],
    )
    return out, signal


def _static_behind_news(
    conn: sqlite3.Connection, now: datetime, weight: float
) -> tuple[list[Suggestion], Signal]:
    since = (now.astimezone(UTC) - timedelta(days=CA_WINDOW_DAYS)).isoformat()
    rows = conn.execute(
        "select l.dst_id as node_id, n.title, count(*) as headlines "
        "from link l join syllabus_node n on n.id = l.dst_id "
        "join practice_headline h on l.src_id = h.source_id || ':' || h.url_key "
        "where l.src_type = ? and l.kind = ? and l.dst_type = 'node' and h.published_at >= ? "
        "group by l.dst_id, n.title order by headlines desc, l.dst_id limit ?",
        (_CA_SRC_TYPE, _CA_LINK_KIND, since, MAX_CA_NODES_CHECKED),
    ).fetchall()
    out = []
    for row in rows:
        coverage = distinct_scope_coverage(conn, row["node_id"])
        if coverage is None:
            continue
        weak = coverage["sessions"] == 0 or (
            coverage["percent"] is not None and coverage["percent"] < WEAK_PERCENT
        )
        if not weak:
            continue
        titles = [
            r[0]
            for r in conn.execute(
                "select h.title from link l "
                "join practice_headline h on l.src_id = h.source_id || ':' || h.url_key "
                "where l.src_type = ? and l.kind = ? and l.dst_type = 'node' "
                "and l.dst_id = ? and h.published_at >= ? order by h.published_at desc limit 3",
                (_CA_SRC_TYPE, _CA_LINK_KIND, row["node_id"], since),
            )
        ]
        percent_text = f"{coverage['percent']}%" if coverage["percent"] is not None else "target set nahi"
        out.append(
            Suggestion(
                id=f"static_behind_news:{row['node_id']}",
                kind="static_behind_news",
                node_id=row["node_id"],
                title=row["title"],
                action="read_static",
                reason=(
                    f"News mein {row['title']} aaya ({row['headlines']} linked headlines, "
                    f"{CA_WINDOW_DAYS} din), par static base kamzor hai: "
                    f"{coverage['sessions']} "
                    f"verified sessions, coverage {percent_text}. Pehle static padho, phir news."
                ),
                data={
                    "linked_headlines_7d": row["headlines"],
                    "verified_sessions": coverage["sessions"],
                    "verified_pages": coverage["verified_pages"],
                    "target_pages": coverage["target_pages"],
                    "coverage_percent": coverage["percent"],
                },
                detail=titles,
                score=round((35 + 5 * row["headlines"]) * weight, 2),
            )
        )
    signal = Signal(
        kind="static_behind_news",
        enough_data=bool(rows),
        found=len(out),
        note=(
            "Sirf owner-linked headlines gine gaye; bina link wali news se kuch assume nahi kiya."
            if rows
            else f"Pichhle {CA_WINDOW_DAYS} din mein owner-linked headline nahi hai."
        ),
    )
    return out, signal


def _source_budget(conn: sqlite3.Connection, weight: float) -> tuple[list[Suggestion], Signal]:
    rows = conn.execute(
        "select l.dst_id as node_id, n.title, count(distinct l.src_id) as sources "
        "from link l join syllabus_node n on n.id = l.dst_id "
        "join document d on cast(d.id as text) = l.src_id "
        "where l.src_type = 'document' and l.dst_type = 'node' and l.kind = 'tag' "
        "group by l.dst_id, n.title having sources > ? order by sources desc, l.dst_id",
        (SOURCE_BUDGET,),
    ).fetchall()
    out = []
    for row in rows:
        titles = [
            r[0]
            for r in conn.execute(
                "select d.title from link l join document d on cast(d.id as text) = l.src_id "
                "where l.src_type = 'document' and l.dst_type = 'node' and l.kind = 'tag' "
                "and l.dst_id = ? order by d.title, d.id limit 8",
                (row["node_id"],),
            )
        ]
        out.append(
            Suggestion(
                id=f"source_budget:{row['node_id']}",
                kind="source_budget",
                node_id=row["node_id"],
                title=row["title"],
                action="consolidate_sources",
                reason=(
                    f"{row['title']} par {row['sources']} sources ho gaye (budget {SOURCE_BUDGET}). "
                    "Top rankers kam sources, zyada revision karte hain — ek chuno, baaki park karo."
                ),
                data={"sources": row["sources"], "budget": SOURCE_BUDGET},
                detail=titles,
                score=round((15 + 5 * (row["sources"] - SOURCE_BUDGET)) * weight, 2),
            )
        )
    signal = Signal(
        kind="source_budget",
        enough_data=True,
        found=len(out),
        note="Sirf accepted document links gine gaye; unaccepted suggestions verified nahi hain.",
    )
    return out, signal


def _approved_ids(conn: sqlite3.Connection, day: date) -> set[str]:
    row = conn.execute(
        "select value_json from setting where key = ?", (APPROVAL_PREFIX + day.isoformat(),)
    ).fetchone()
    try:
        value = json.loads(row[0]) if row else None
    except (TypeError, ValueError):
        return set()
    ids = value.get("suggestion_ids") if isinstance(value, dict) else None
    return {i for i in ids if isinstance(i, str)} if isinstance(ids, list) else set()


def _plan_hash(conn: sqlite3.Connection, day: date) -> str:
    row = conn.execute(
        "select value_json from setting where key = ?", (f"plan:{day.isoformat()}",)
    ).fetchone()
    return hashlib.sha256((row[0] if row else "").encode()).hexdigest()


def _isolated(kind, build) -> tuple[list[Suggestion], Signal]:
    """One broken signal reports itself unavailable; the rest still answer."""
    try:
        return build()
    except Exception:  # noqa: BLE001 - isolation is the point; note says so
        return [], Signal(
            kind=kind,
            enough_data=False,
            found=0,
            note="Ye signal abhi padha nahi ja saka; baaki signals se list bani hai.",
        )


def snapshot(conn: sqlite3.Connection, now: datetime, *, roster) -> NextStudyOut:
    """Read-only join. ``roster`` is the checked syllabus roster or None."""
    today = ist_today(now)
    exam = last_sixty_snapshot(conn, today)
    days_left = exam.days_left
    if exam.exam_date is None:
        mode = "no_exam_date"
    elif days_left is not None and days_left < 0:
        mode = "exam_passed"
    elif exam.in_last_60:
        mode = "last_60"
    else:
        mode = "normal"
    weights = _weights(days_left)
    forgetting, forgetting_signal = _isolated(
        "forgetting_risk", lambda: _forgetting(conn, now, weights["forgetting_risk"])
    )
    drifted, drift_signal = _isolated("drift", lambda: _drift(conn, now, roster, weights))
    static, static_signal = _isolated(
        "static_behind_news",
        lambda: _static_behind_news(conn, now, weights["static_behind_news"]),
    )
    budget, budget_signal = _isolated("source_budget", lambda: _source_budget(conn, weights["source_budget"]))

    ranked = sorted(
        [*forgetting, *static, *drifted, *budget],
        key=lambda s: (-s.score, _KIND_ORDER[s.kind], s.title, s.id),
    )
    approved = _approved_ids(conn, today)
    picked: list[Suggestion] = []
    by_node: dict[str, Suggestion] = {}
    for suggestion in ranked:
        existing = by_node.get(suggestion.node_id)
        if existing is not None:
            if suggestion.kind not in existing.also:
                existing.also.append(suggestion.kind)
            continue
        if len(picked) >= MAX_SUGGESTIONS:
            continue
        suggestion.approved = suggestion.id in approved
        by_node[suggestion.node_id] = suggestion
        picked.append(suggestion)
    return NextStudyOut(
        date=today,
        exam_date=exam.exam_date,
        days_left=days_left,
        mode=mode,
        suggestions=picked,
        signals=[drift_signal, forgetting_signal, static_signal, budget_signal],
        plan_hash=_plan_hash(conn, today),
    )


def approve(conn: sqlite3.Connection, body: ApproveIn, now: datetime, *, roster) -> NextStudyOut:
    """Record the owner's approval only; the committed plan is never written."""
    today = ist_today(now)
    if body.date != today:
        raise Conflict("The date changed. Reload today's list before approving.")
    current = snapshot(conn, now, roster=roster)
    if body.plan_hash is not None and body.plan_hash != current.plan_hash:
        raise Conflict("Today's plan changed since this list was shown. Reload before approving.")
    offered = {s.id for s in current.suggestions}
    unknown = [i for i in body.suggestion_ids if i not in offered]
    if unknown:
        raise Conflict("That suggestion is no longer offered today. Reload the list.")
    key = APPROVAL_PREFIX + today.isoformat()
    wanted = list(dict.fromkeys(body.suggestion_ids))
    if wanted and _approved_ids(conn, today) == set(wanted):
        row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
        try:
            existing = json.loads(row[0]) if row else None
        except (TypeError, ValueError):
            existing = None
        if isinstance(existing, dict) and existing.get("plan_hash") == current.plan_hash:
            return current  # idempotent replay: nothing rewritten
    if body.suggestion_ids:
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json = excluded.value_json",
            (
                key,
                json.dumps(
                    {
                        "suggestion_ids": wanted,
                        "plan_hash": current.plan_hash,
                        "approved_at": now.astimezone(UTC).isoformat(),
                    },
                    sort_keys=True,
                ),
            ),
        )
    else:
        conn.execute("delete from setting where key = ?", (key,))
    return snapshot(conn, now, roster=roster)
