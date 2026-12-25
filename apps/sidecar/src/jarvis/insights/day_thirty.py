"""Day 1 and now, per topic: the change seen in answers, never in hours (specs/day-thirty.feature)."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from math import sqrt
from typing import Literal, get_args

from pydantic import BaseModel

from jarvis.review.topic_evidence import Answer, Kind, Tree, answers, load_tree

THEN_DAYS = 7
NOW_DAYS = 14
OPENS_AFTER_DAYS = 30  # more than THEN_DAYS + NOW_DAYS, so the two windows never overlap
MIN_QUESTIONS = 5
Z_90 = 1.6449  # two-sided 90%

# The headline is the first comparable kind in this order.
KINDS: tuple[tuple[Kind, str, str], ...] = (
    ("pyq", "Past UPSC questions", "past questions"),
    ("review", "Reviews, a question seen again later", "review questions"),
    ("check", "Recall checks, right after reading", "recall check questions"),
)

Verdict = Literal["better", "lower", "within_chance"]
State = Literal["better", "lower", "within_chance", "waiting", "thin"]

INTERPRETATION = (
    "This counts right answers, not hours. Each question counts once: your first answer to it in the first "
    "7 days, and your latest in the last 14. Better or lower is said only when the gap is wider than a 90% "
    "chance range. Questions differ in difficulty, and among many topics one or two can still look changed "
    "by luck, so read it as a sign, not as proof."
)


class RightOf(BaseModel):
    right: int
    total: int


class KindThenAndNow(BaseModel):
    kind: Kind
    label: str
    then: RightOf
    now: RightOf
    verdict: Verdict
    seen_before: int
    note: str


class TopicThenAndNow(BaseModel):
    node_id: str
    title: str
    state: State
    day: int
    opens_on: date
    sentence: str
    headline: KindThenAndNow | None
    others: list[KindThenAndNow]
    missing: list[str]


class ThenAndNowCounts(BaseModel):
    better: int
    within_chance: int
    lower: int
    waiting: int
    thin: int


class ThenAndNow(BaseModel):
    as_of: date
    counts: ThenAndNowCounts
    topics: list[TopicThenAndNow]
    interpretation: str


def wilson(right: int, total: int, z: float = Z_90) -> tuple[float, float]:
    """Wilson score interval for one share. It stays sensible for 5 answers and for 0 or all right."""
    share, z2 = right / total, z * z
    centre = share + z2 / (2 * total)
    half = z * sqrt(share * (1 - share) / total + z2 / (4 * total * total))
    scale = 1 + z2 / total
    return max(0.0, (centre - half) / scale), min(1.0, (centre + half) / scale)


def change_range(then: tuple[int, int], now: tuple[int, int], z: float = Z_90) -> tuple[float, float]:
    """Newcombe's interval (1998, method 10) for now minus then, each given as (right, total)."""
    p_then, p_now = then[0] / then[1], now[0] / now[1]
    then_low, then_high = wilson(*then, z)
    now_low, now_high = wilson(*now, z)
    change = p_now - p_then
    return (
        change - sqrt((p_now - now_low) ** 2 + (then_high - p_then) ** 2),
        change + sqrt((now_high - p_now) ** 2 + (p_then - then_low) ** 2),
    )


def _group(tree: Tree, node_id: str) -> str | None:
    """Microthemes hold too few answers, so they count for the nearest topic, else the subject."""
    path = tree.path(node_id)
    for kind in ("topic", "subject"):
        for node in path:
            if tree.nodes[node]["kind"] == kind:
                return node
    return path[0] if path else None


def _day(moment: datetime) -> date:
    return moment.astimezone().date()


def _spoken(day: date) -> str:
    return f"{day.day} {day:%B %Y}"


def _count(found: Iterable[Answer]) -> RightOf:
    found = list(found)
    return RightOf(right=sum(a.correct for a in found), total=len(found))


def _note(seen: int, total: int) -> str:
    if seen == 0:
        return f"All {total} recent questions were new to you in this topic."
    if seen == total:
        return (
            f"You had answered all {total} recent questions before, so this shows recall of those questions. "
            "It is not proof on new ones."
        )
    return (
        f"You had answered {seen} of the {total} recent questions before. "
        "That part shows recall of those questions, not proof on new ones."
    )


VERDICTS: dict[Verdict, str] = {
    "better": "Better than at the start, by more than chance would easily give.",
    "lower": "Lower than at the start, by more than chance would easily give. Forgetting is normal: "
    "a short revision of this topic is a good next step.",
    "within_chance": "Too close to call: these answers do not show a clear change.",
}


def _compare(kind: Kind, label: str, then: RightOf, now: list[Answer], seen: int) -> KindThenAndNow:
    counted = _count(now)
    low, high = change_range((then.right, then.total), (counted.right, counted.total))
    verdict: Verdict = "better" if low > 0 else "lower" if high < 0 else "within_chance"
    return KindThenAndNow(
        kind=kind,
        label=label,
        then=then,
        now=counted,
        verdict=verdict,
        seen_before=seen,
        note=_note(seen, counted.total),
    )


def _topic(tree: Tree, node_id: str, found: list[Answer], today: date) -> TopicThenAndNow:
    """`found` holds every answer of the topic, oldest first."""
    first = _day(found[0].at)
    then_ends, now_starts = first + timedelta(days=THEN_DAYS - 1), today - timedelta(days=NOW_DAYS - 1)
    first_seen: dict[str, datetime] = {}
    then: dict[Kind, dict[str, Answer]] = defaultdict(dict)
    now: dict[Kind, dict[str, Answer]] = defaultdict(dict)
    for a in found:
        first_seen.setdefault(a.item, a.at)
        if _day(a.at) <= then_ends:
            then[a.kind].setdefault(a.item, a)
        if _day(a.at) >= now_starts:
            now[a.kind][a.item] = a

    day = (today - first).days + 1
    opens_on = first + timedelta(days=OPENS_AFTER_DAYS)
    used = [k for k in KINDS if any(a.kind == k[0] for a in found)]
    compared: list[KindThenAndNow] = []
    missing: list[str] = []
    state: State
    if today < opens_on:
        state = "waiting"
        sentence = _waiting(day, opens_on, then_ends, max((len(then[k]), noun) for k, _, noun in used))
    else:
        for kind, label, _ in used:
            if len(then[kind]) >= MIN_QUESTIONS <= len(now[kind]):
                recent = list(now[kind].values())
                seen = sum(first_seen[a.item] < a.at for a in recent)
                compared.append(_compare(kind, label, _count(then[kind].values()), recent, seen))
        if compared:
            state = compared[0].verdict
            sentence = VERDICTS[state]
        else:
            state = "thin"
            sentence, missing = _thin([(noun, len(then[k]), len(now[k])) for k, _, noun in used])
    return TopicThenAndNow(
        node_id=node_id,
        title=tree.title(node_id),
        state=state,
        day=day,
        opens_on=opens_on,
        sentence=sentence,
        headline=compared[0] if compared else None,
        others=compared[1:],
        missing=missing,
    )


def _waiting(day: int, opens_on: date, then_ends: date, best: tuple[int, str]) -> str:
    """`best` is the kind with the most questions in the first days: only it can still be compared."""
    said = f"Day {day}. The comparison opens on {_spoken(opens_on)}."
    count, noun = best
    if count >= MIN_QUESTIONS:
        return said
    if day <= THEN_DAYS:
        return (
            f"{said} {MIN_QUESTIONS - count} more different {noun} by {_spoken(then_ends)} "
            "will give it a fair start."
        )
    return (
        f"{said} The first {THEN_DAYS} days had too few answers to compare with "
        f"({count} of {MIN_QUESTIONS} different {noun}), so it will not show a change."
    )


def _thin(kinds: list[tuple[str, int, int]]) -> tuple[str, list[str]]:
    def short(count: int, noun: str, when: str) -> str:
        return f"{count} of {MIN_QUESTIONS} different {noun} in the {when} days"

    if started := [k for k in kinds if k[1] >= MIN_QUESTIONS]:
        noun, _, now = max(started, key=lambda k: k[2])
        return (
            f"Too few recent answers. {MIN_QUESTIONS - now} more different {noun} would open it.",
            [short(now, noun, f"last {NOW_DAYS}") for noun, _, now in started],
        )
    # More answers now cannot repair the start, so only the start is named.
    return (
        f"The first {THEN_DAYS} days had too few answers of one kind, and they are over, "
        "so this topic cannot be compared with its start.",
        [short(then, noun, f"first {THEN_DAYS}") for noun, then, _ in kinds],
    )


def _order(topic: TopicThenAndNow) -> tuple:
    if topic.headline and topic.state != "within_chance":
        then, now = topic.headline.then, topic.headline.now
        return 0, -abs(now.right / now.total - then.right / then.total), topic.title, topic.node_id
    place = ("within_chance", "waiting", "thin").index(topic.state) + 1
    return place, topic.opens_on.toordinal() if topic.state == "waiting" else 0, topic.title, topic.node_id


def then_and_now(conn: sqlite3.Connection, now: datetime | None = None) -> ThenAndNow:
    until = now or datetime.now(UTC)
    tree, today = load_tree(conn), _day(until)
    grouped: dict[str, list[Answer]] = defaultdict(list)
    for answer in answers(conn, until):
        if group := _group(tree, answer.node_id):
            grouped[group].append(answer)
    topics = sorted((_topic(tree, node, found, today) for node, found in grouped.items()), key=_order)
    return ThenAndNow(
        as_of=today,
        counts=ThenAndNowCounts(**{s: sum(t.state == s for t in topics) for s in get_args(State)}),
        topics=topics,
        interpretation=INTERPRETATION,
    )
