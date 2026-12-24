"""Brain Context Pack v1: a compact, code-built student profile added to LLM prompts (no LLM involved)."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta

from jarvis.planner import topic_day

MAX_CHARS = 6000
MIN_ATTEMPTS_FOR_WEAK = 3
MAX_TITLE = 120
MAX_PLAN_ITEMS = 12


def _setting(conn: sqlite3.Connection, key: str) -> object:
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    try:
        return json.loads(row["value_json"]) if row else None
    except (TypeError, ValueError):
        return None


def _exam_date(conn: sqlite3.Connection, today: date) -> str:
    try:
        exam = date.fromisoformat(str(_setting(conn, "exam_date")))
    except ValueError:
        return "not set"
    return f"{exam.isoformat()} ({max(0, (exam - today).days)} days left)"


def _plan(conn: sqlite3.Connection, today: date) -> str:
    """Today's committed plan: kinds, syllabus subject titles and minutes only, never free text."""
    titles = {r["id"]: r["title"] for r in conn.execute("select id,title from syllabus_node")}
    plan = _setting(conn, f"plan:{today.isoformat()}")
    parts: list[str] = []
    if isinstance(plan, dict) and isinstance(plan.get("blocks"), list):
        for block in plan["blocks"]:
            if not isinstance(block, dict) or type(block.get("minutes")) is not int:
                continue
            label = {
                "study": titles.get(block.get("subject_id")),
                "revision": titles.get(block.get("subject_id")),
                "review": "revision",
                "catch_up": "catch-up recall",
                "test": "practice test",
            }.get(block.get("kind"))
            if label:
                parts.append(f"{label[:MAX_TITLE]} {block['minutes']}m")
    if not parts:
        row = conn.execute("select value_json from setting where key=?", (topic_day.KEY,)).fetchone()
        try:
            stored = topic_day.parse_schedule(row["value_json"]).plans.get(today.isoformat()) if row else None
        except topic_day.Conflict:
            stored = None
        for topic in stored.draft.topics if stored else []:
            if topic.node_id in titles:
                parts.append(f"{titles[topic.node_id][:MAX_TITLE]} {topic.minutes}m")
    return ", ".join(parts[:MAX_PLAN_ITEMS]) or "none committed"


def build_context_pack(conn: sqlite3.Connection, now: datetime | None = None) -> str:
    today = (now or datetime.now()).astimezone().date()
    target = _setting(conn, "exam_target")
    exam = " ".join(target.split())[:60] if isinstance(target, str) and target.strip() else "Prelims 2028"
    lines = [
        f"STUDENT: exam={exam}  exam_date={_exam_date(conn, today)}  medium=EN",
        f"TODAY'S PLAN: {_plan(conn, today)}",
    ]

    weak = conn.execute(
        "select n.title as title, count(*) as total, sum(a.correct) as right "
        "from attempt a join link l on l.src_type='session' and l.src_id = cast(a.session_id as text) "
        "and l.dst_type='node' and l.kind='tag' join syllabus_node n on n.id = l.dst_id "
        "group by n.id having total >= ? order by (1.0 * right / total) asc, total desc limit 5",
        (MIN_ATTEMPTS_FOR_WEAK,),
    ).fetchall()
    if weak:
        items = ", ".join(
            f"{r['title'][:MAX_TITLE]} (ret {round(100 * r['right'] / r['total'])}%, {r['total']} answers)"
            for r in weak
        )
        lines.append(f"WEAK NODES (top 5): {items}")
    else:
        lines.append("WEAK NODES: no attempts yet")

    since = (datetime.now(UTC) - timedelta(days=14)).isoformat()
    kinds = conn.execute(
        "select mistake_type, count(*) as n from attempt where correct = 0 and mistake_type is not null "
        "and answered_at >= ? group by mistake_type order by n desc",
        (since,),
    ).fetchall()
    total = sum(r["n"] for r in kinds)
    if total:
        lines.append(
            "MISTAKES (last 14d): "
            + " · ".join(f"{r['mistake_type']} {round(100 * r['n'] / total)}%" for r in kinds)
        )
    else:
        lines.append("MISTAKES (last 14d): none recorded")

    lines.append("STYLE: no-mercy feedback; Hindi terms ok")
    out = ""
    for line in lines:  # drop whole lines at the limit, never half a fact
        if len(out) + len(line) + 1 <= MAX_CHARS:
            out += line + "\n"
    return out.rstrip("\n")
