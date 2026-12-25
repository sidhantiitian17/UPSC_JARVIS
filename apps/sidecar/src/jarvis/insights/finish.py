"""A likely finish range from measured progress, silent below two weeks (weekly-brain-review.feature)."""

from __future__ import annotations

import math
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel

from jarvis.gate.evidence import checked_pass

MIN_DAYS = 14
MIN_STUDY_DAYS = 5
WINDOW_DAYS = 56
WEEK = 7
SLOW, FAST = 0.2, 0.8  # the middle of the measured weeks: neither the best nor the worst ones
MAX_WEEKS = 520


class FinishRange(BaseModel):
    state: Literal["no_targets", "too_early", "no_progress", "ready", "done"]
    message: str
    targeted_nodes: int
    target_pages: int
    remaining_pages: float
    data_days: int
    study_days: int
    pages_per_week: float | None = None
    slow_pages_per_week: float | None = None
    fast_pages_per_week: float | None = None
    earliest: date | None = None
    likely: date | None = None
    latest: date | None = None  # None with state "ready": the slow weeks had no progress


def _progress(conn: sqlite3.Connection, now: datetime) -> tuple[dict[str, int], dict[str, float], dict]:
    """(targets, counted pages per target, counted pages gained per local day).

    As in the coverage tree, a page counts for the nearest target at or above its tag, once, at its best
    retention, and a target never counts more than its own pages.
    """
    nodes = {r["id"]: r for r in conn.execute("select id,parent_id,target_pages from syllabus_node")}
    targets = {i: n["target_pages"] for i, n in nodes.items() if n["target_pages"]}

    def owner(node: str | None) -> str | None:
        seen = set()
        while node in nodes and node not in seen:
            if node in targets:
                return node
            seen.add(node)
            node = nodes[node]["parent_id"]
        return None

    tags: dict[int, set[str]] = defaultdict(set)
    for r in conn.execute(
        "select src_id,dst_id from link where src_type='session' and dst_type='node' and kind='tag'"
    ):
        if target := owner(r["dst_id"]):
            tags[int(r["src_id"])].add(target)

    best: dict[str, dict[tuple[int, int], int]] = defaultdict(dict)
    raw: dict[str, int] = defaultdict(int)
    counted: dict[str, float] = defaultdict(float)
    gained: dict[date, float] = defaultdict(float)
    for s in conn.execute(
        "select s.id,s.document_id,cs.page as first_page,ce.page as last_page,r.retention_pct,r.finished_at "
        "from study_session s join gate_result r on r.session_id=s.id "
        "join chunk cs on cs.id=s.start_chunk_id join chunk ce on ce.id=s.end_chunk_id "
        f"where {checked_pass('r')} and s.status='done' and julianday(r.finished_at)<=julianday(?) "
        "order by julianday(r.finished_at),s.id",
        (now.astimezone(UTC).isoformat(),),
    ):
        day = datetime.fromisoformat(s["finished_at"]).astimezone().date()
        for target in tags.get(s["id"], ()):
            pages = best[target]
            for page in range(s["first_page"], s["last_page"] + 1):
                key = (s["document_id"], page)
                old = pages.get(key, 0)
                if s["retention_pct"] > old:
                    raw[target] += s["retention_pct"] - old
                    pages[key] = s["retention_pct"]
            after = min(raw[target] / 100, targets[target])
            gained[day] += after - counted[target]
            counted[target] = after
    return targets, counted, gained


def _at(values: list[float], share: float) -> float:
    ordered = sorted(values)
    place = share * (len(ordered) - 1)
    low = math.floor(place)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (place - low)


def finish_range(conn: sqlite3.Connection, now: datetime) -> FinishRange:
    today = now.astimezone().date()
    targets, counted, gained = _progress(conn, now)
    total = sum(targets.values())
    left = max(0.0, total - sum(counted.values()))
    first = min(gained, default=today)
    data_days = (today - first).days + 1 if gained else 0
    base = {
        "targeted_nodes": len(targets),
        "target_pages": total,
        "remaining_pages": round(left, 1),
        "data_days": data_days,
        "study_days": len(gained),
    }
    if not targets:
        return FinishRange(
            state="no_targets",
            message="Set a page target for your topics in the syllabus to see a finish date.",
            **base,
        )
    if left < 0.05:
        return FinishRange(state="done", message="Every page you set as a target is verified.", **base)
    if data_days < MIN_DAYS or len(gained) < MIN_STUDY_DAYS:
        return FinishRange(
            state="too_early",
            message=f"A finish date needs {MIN_DAYS} days of data with {MIN_STUDY_DAYS} study days on "
            f"targeted topics. So far: {data_days} days, {len(gained)} study days.",
            **base,
        )
    start = max(first, today - timedelta(days=WINDOW_DAYS - 1))
    per_day = [gained.get(start + timedelta(days=i), 0.0) for i in range((today - start).days + 1)]
    # Every run of seven days, going round at the end, so that each day weighs the same.
    count = len(per_day)
    weeks = [sum(per_day[(i + j) % count] for j in range(WEEK)) for i in range(count)]
    mean = sum(per_day) / len(per_day) * WEEK
    if mean <= 0:
        return FinishRange(
            state="no_progress",
            message=f"No new target pages were verified in the last {len(per_day)} days, "
            "so there is no speed to go by.",
            **base,
        )
    slow, fast = min(mean, _at(weeks, SLOW)), max(mean, _at(weeks, FAST))

    def day_at(rate: float) -> date | None:
        weeks_left = left / rate if rate > 0 else math.inf
        return today + timedelta(days=math.ceil(weeks_left * WEEK)) if weeks_left <= MAX_WEEKS else None

    return FinishRange(
        state="ready",
        message="From your verified pages of the last weeks. It moves with your pace and is not a promise.",
        pages_per_week=round(mean, 1),
        slow_pages_per_week=round(slow, 1),
        fast_pages_per_week=round(fast, 1),
        earliest=day_at(fast),
        likely=day_at(mean),
        latest=day_at(slow),
        **base,
    )
