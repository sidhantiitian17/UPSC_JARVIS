"""One thing to do now, with its reason and the right page: before the first block, and after a break.

From today's committed plan when there is one, else from the "what to study next" signals. Reads only.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta

from jarvis.brain.agent.moments import Button, Found, Here, short
from jarvis.coverage.service import dashboard_today
from jarvis.planner import next_study
from jarvis.planner.service import planner_status
from jarvis.study.last_place import last_place
from jarvis.syllabus.active_ontology import checked_roster

KIND = "next"
RANK = 60
MOST = 3
FRESH = timedelta(minutes=15)
WHY = {
    "forgetting_risk": "next.why_risk",
    "drift_under_served": "next.why_time",
    "static_behind_news": "next.why_news",
}


def look(here: Here) -> Found | None:
    detail = _when(here)
    if detail is None or f"{KIND}:{detail}" in here.done:
        return None
    found = candidates(here)
    if not found:
        return None
    return Found(**{**vars(found[0]), "detail": detail})


def _when(here: Here) -> str | None:
    ui = here.ui
    if ui.timer == "expired" and ui.timer_kind == "break" and ui.timer_ended_at is not None:
        age = here.now - ui.timer_ended_at
        return f"{int(ui.timer_ended_at.timestamp())}" if timedelta(minutes=-1) <= age <= FRESH else None
    if ui.timer != "idle" or _started_today(here):
        return None
    planned = (
        here.state.planner_snapshot_available() and planner_status(here.conn, here.now)["committed_today"]
    )
    return "first" if planned or here.event == "app_opened" else None


def _started_today(here: Here) -> bool:
    row = here.conn.execute("select max(started_at) from study_session").fetchone()
    return bool(row[0]) and datetime.fromisoformat(row[0]).astimezone().date() >= here.now.astimezone().date()


def candidates(here: Here) -> list[Found]:
    found = (_from_plan(here) or _from_signals(here))[:MOST]
    return [Found(**{**vars(f), "more": len(found) > 1}) for f in found]


def _from_plan(here: Here) -> list[Found]:
    if not here.state.planner_snapshot_available():
        return []
    committed = planner_status(here.conn, here.now)["committed_today"]
    if not committed:
        return []
    today = dashboard_today(here.conn, here.now)
    cards = min(today["review_eligible_today"], today["review_remaining_today"])
    left = today["verified_minutes_today"]  # planned blocks that this already covers are behind us
    out, seen = [], set()
    for block in committed["blocks"]:
        if block["kind"] == "review" and cards:
            text = here.tell("next.review", cards=cards)
            open_today = Button("app.navigate", {"screen": "today"}, here.tell("review.start"))
            out.append(Found(text=text, why=here.tell("next.why_plan"), buttons=(open_today,)))
        elif block["kind"] in ("study", "revision") and block.get("subject"):
            if left >= block["minutes"]:
                left -= block["minutes"]
                continue
            topic = block.get("topic") or block["subject"]
            if topic in seen:
                continue
            seen.add(topic)
            text = here.tell("next.study", topic=short(topic), minutes=block["minutes"])
            node = block.get("node_id") or block["subject_id"]
            out.append(
                Found(
                    text=text, why=here.tell("next.why_plan"), buttons=_buttons(here, node, block["minutes"])
                )
            )
    return out


def _from_signals(here: Here) -> list[Found]:
    try:
        roster = checked_roster(here.conn, available=here.state.ontology_available)
    except sqlite3.Error:
        roster = None
    out = []
    for item in next_study.snapshot(here.conn, here.now, roster=roster).suggestions:
        if item.kind in WHY:
            why = here.tell(WHY[item.kind], count=item.data.get("below_target"))
            text = here.tell("next.topic", topic=short(item.title))
            out.append(Found(text=text, why=why, buttons=_buttons(here, item.node_id, None)))
    return out


def _buttons(here: Here, node_id: str | None, minutes: int | None) -> tuple[Button, ...]:
    start = {"op": "start_focus"} | ({"minutes": min(minutes, 180)} if minutes else {})
    focus = Button("timer.control", start, here.tell("next.focus"))
    place = last_place(here.conn, node_id) if node_id else None
    if place is None:
        return (focus,)
    document_id, page = place
    label = here.tell("next.book", page=page)
    return (Button("library.open", {"document_id": document_id, "page": page}, label), focus)
