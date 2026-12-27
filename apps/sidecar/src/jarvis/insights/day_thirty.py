"""Day 1 and now, per topic: the change seen in answers, never in hours (specs/day-thirty.feature)."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from math import sqrt
from typing import Literal, get_args

from pydantic import BaseModel

from jarvis.review.topic_evidence import Answer, Kind, Tree, answers, load_tree

THEN_DAYS = 7
NOW_DAYS = 14
OPENS_AFTER_DAYS = 30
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
    "This counts right answers, not hours. The start is your first 7 days with one kind of question, or "
    "longer until it holds 5 different ones. Each question counts once: your first answer to it at the "
    "start, and your latest in the last 14 days. Better or lower is said only when the gap is wider than "
    "a 90% chance range. Questions differ in difficulty, and among many topics one or two can still look "
    "changed by luck, so read it as a sign, not as proof."
)


class RightOf(BaseModel):
    right: int
    total: int


class KindThenAndNow(BaseModel):
    kind: Kind
    label: str
    then_from: date
    then_to: date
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
    opens_on: date | None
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


@dataclass(frozen=True)
class _Kind:
    """The answers of one kind on one topic, split into the start and the last days."""

    kind: Kind
    label: str
    noun: str
    first: date
    then: dict[str, Answer]
    then_to: date
    now: dict[str, Answer]

    @property
    def opens_on(self) -> date | None:
        """None while the start is still too thin. The last days never reach back into the start."""
        if len(self.then) < MIN_QUESTIONS:
            return None
        return max(self.first + timedelta(days=OPENS_AFTER_DAYS), self.then_to + timedelta(days=NOW_DAYS))


def _split(kind: Kind, label: str, noun: str, found: list[Answer], today: date) -> _Kind:
    """`found` is oldest first. A quiet first week does not lock a topic out: its start just takes longer."""
    first = _day(found[0].at)
    then_to = first + timedelta(days=THEN_DAYS - 1)
    now_from = today - timedelta(days=NOW_DAYS - 1)
    then: dict[str, Answer] = {}
    now: dict[str, Answer] = {}
    for a in found:
        day = _day(a.at)
        if a.item not in then and (day <= then_to or len(then) < MIN_QUESTIONS):
            then[a.item] = a
            then_to = max(then_to, day)
        if day >= now_from:
            now[a.item] = a
    return _Kind(kind, label, noun, first, then, then_to, now)


def _compare(k: _Kind, first_seen: dict[str, datetime]) -> KindThenAndNow:
    then, now = _count(k.then.values()), _count(k.now.values())
    low, high = change_range((then.right, then.total), (now.right, now.total))
    verdict: Verdict = "better" if low > 0 else "lower" if high < 0 else "within_chance"
    seen = sum(first_seen[a.item] < a.at for a in k.now.values())
    return KindThenAndNow(
        kind=k.kind,
        label=k.label,
        then_from=k.first,
        then_to=k.then_to,
        then=then,
        now=now,
        verdict=verdict,
        seen_before=seen,
        note=_note(seen, now.total),
    )


def _topic(tree: Tree, node_id: str, found: list[Answer], today: date) -> TopicThenAndNow:
    """`found` holds every answer of the topic, oldest first."""
    first_seen: dict[str, datetime] = {}
    for a in found:
        first_seen.setdefault(a.item, a.at)
    used = [
        _split(kind, label, noun, own, today)
        for kind, label, noun in KINDS
        if (own := [a for a in found if a.kind == kind])
    ]
    open_now = [k for k in used if k.opens_on and k.opens_on <= today]
    later = [k for k in used if k.opens_on and k.opens_on > today]
    full = [k for k in open_now if len(k.now) >= MIN_QUESTIONS]
    compared = [_compare(k, first_seen) for k in full]
    first = full[0].first if full else min(k.first for k in used)
    day = (today - first).days + 1
    opens_on: date | None = None
    missing: list[str] = []
    state: State
    if compared:
        state = compared[0].verdict
        sentence = VERDICTS[state]
    elif open_now:
        state = "thin"
        best = max(open_now, key=lambda k: len(k.now))
        sentence = (
            f"Too few recent answers. {MIN_QUESTIONS - len(best.now)} more different {best.noun} "
            "would open the comparison."
        )
        missing = [
            f"{len(k.now)} of {MIN_QUESTIONS} different {k.noun} in the last {NOW_DAYS} days"
            for k in open_now
        ]
    elif later:
        state = "waiting"
        opens_on = min(k.opens_on for k in later if k.opens_on)
        sentence = f"Day {day}. The comparison opens on {_spoken(opens_on)}."
    else:
        state = "thin"
        best = max(used, key=lambda k: len(k.then))
        sentence = (
            f"{MIN_QUESTIONS - len(best.then)} more different {best.noun} will give this topic a start "
            "to compare with."
        )
        missing = [f"{len(k.then)} of {MIN_QUESTIONS} different {k.noun} so far" for k in used]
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


def _order(topic: TopicThenAndNow) -> tuple:
    if topic.headline and topic.state != "within_chance":
        then, now = topic.headline.then, topic.headline.now
        return 0, -abs(now.right / now.total - then.right / then.total), topic.title, topic.node_id
    place = ("within_chance", "waiting", "thin").index(topic.state) + 1
    return place, topic.opens_on.toordinal() if topic.opens_on else 0, topic.title, topic.node_id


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
