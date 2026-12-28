"""The daily digest: merge near-duplicate headlines, score them and compare them with the owner's reading.

Rules only, over headlines and publisher summaries that are already saved. `digest_ai` may add a model's view.
"""

from __future__ import annotations

import re
import sqlite3
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.ask.search import content, words
from jarvis.coverage.service import distinct_scope_coverage
from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.current_affairs.service import FETCHED_KEY, IST, load_setting
from jarvis.current_affairs.snapshot import (
    TOPICS,
    NewspaperTopic,
    Snapshot,
    SummaryLine,
    keywords,
    lines,
    newspaper_topic,
)
from jarvis.current_affairs.themes import THEMES
from jarvis.library.service import search

MAX_DAY = 250
MAX_WEEK = 2000
BRIEF_STORIES = 10
RELEVANT = 2
WEAK_PERCENT = 30
MAX_TOPICS = 3
MAX_WEAK_TOPICS = 20
WEEK = 7

_ROUTINE = re.compile(
    r"\b(?:greets|greetings|wishes|condoles?|condolences?|pays (?:homage|tributes?)|birth anniversary"
    r"|birthday|cricket|ipl|football|tennis|t20|film|movie|actors?|actress|box office|celebrity|horoscope"
    r"|lottery|photo gallery|weather today|gold price|stocks? to (?:buy|watch))\b"
)
_GENERIC = frozenset(
    """india indian government national state union central centre ministry minister prime new policy issue
    development scheme programme system role various important key related world country year day public
    press release first two one launch include including release announce update""".split()
)

# Different words for the same decision, and decisions that must never be merged.
_YES = frozenset("approve approves approved clear clears cleared nod okay okays pass passes passed".split())
_NO = frozenset(
    """reject rejects rejected withdraw withdraws withdrawn withdrew defer defers deferred oppose opposes
    opposed strike strikes struck stay stays stayed cancel cancels cancelled quash quashes quashed deny denies
    denied not no without""".split()
)


class DailySource(BaseModel):
    source_id: str
    source_name: str
    title: str
    url: str
    published_at: str
    provenance: Literal["owner_supplied_snapshot", "publisher_feed"]


class DailyTopic(BaseModel):
    node_id: str
    title: str
    matched_words: list[str] = Field(description="Empty when a model suggested it")
    by: Literal["rules", "ai"]


class BookPage(BaseModel):
    document_id: int
    title: str
    page: int


class StaticGap(BaseModel):
    node_id: str
    title: str
    verified_sessions: int
    percent: int | None
    book: BookPage | None


class DailyStory(BaseModel):
    source_id: str
    url: str
    title: str
    published_at: str
    sources: list[DailySource] = Field(description="Every merged headline, this one first")
    relevance: int = Field(ge=0, le=4)
    reason: str
    relevance_by: Literal["owner", "rules", "ai"]
    rule_relevance: int = Field(ge=0, le=4)
    in_brief: bool
    publisher_summary: str | None
    generated_summary: list[SummaryLine]
    snapshot: Snapshot
    linked_topics: list[DailyTopic]
    suggested_topics: list[DailyTopic]
    read_first: list[StaticGap]


class PastedStory(BaseModel):
    """An article the owner pasted. Its text is not kept."""

    id: str
    url: str
    title: str
    source_name: str
    snapshot: Snapshot
    saved_at: str


class WeakTopic(BaseModel):
    node_id: str
    title: str
    headlines: int
    verified_sessions: int
    percent: int | None


class DailyDigestOut(BaseModel):
    day: date | None
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    minutes: int = 35
    headline_count: int
    topics: list[NewspaperTopic] = Field(
        default=list(TOPICS), description="Newspaper topics in reading order"
    )
    stories: list[DailyStory]
    pasted: list[PastedStory] = Field(default=[], description="Snapshots of articles the owner pasted")
    weak_topics: list[WeakTopic]
    unlinked_relevant: int = Field(description="Relevant headlines of the week without a linked topic")
    ai_pending: int = Field(description="Stories a model has not looked at yet")
    notice: str | None = None


@dataclass
class Headline:
    source_id: str
    url_key: str
    url: str
    title: str
    published_at: str
    fetched: bool
    summary: str | None
    linked: list[str] = field(default_factory=list)

    @property
    def key(self) -> str:
        return f"{self.source_id}:{self.url_key}"

    @property
    def text(self) -> str:
        return f"{self.title}\n{self.summary}" if self.summary else self.title


@dataclass
class Story:
    lead: Headline
    members: list[Headline]
    score: int = 1
    reason: str = ""
    by: Literal["owner", "rules", "ai"] = "rules"
    rule_score: int = 1
    linked: list[str] = field(default_factory=list)
    topics: list[DailyTopic] = field(default_factory=list)
    lines: list[SummaryLine] = field(default_factory=list)
    has_ai: bool = False


class SyllabusIndex:
    """Which topics share uncommon words with a headline. Built once per request."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self.titles: dict[str, str] = {}
        self._nodes: dict[str, list[str]] = defaultdict(list)
        for row in conn.execute(
            "select id,title,kind from syllabus_node order by sort_order,id limit 5000"
        ).fetchall():
            self.titles[row["id"]] = row["title"]
            if row["kind"] != "paper":
                for word in content(row["title"]):
                    if len(word) > 2 and word not in _GENERIC and not word.isdigit():
                        self._nodes[word].append(row["id"])
        self._common = max(3, len(self.titles) // 50)

    def _scores(self, text: str) -> tuple[dict[str, float], dict[str, list[str]], set[str]]:
        scores: dict[str, float] = defaultdict(float)
        matched: dict[str, list[str]] = defaultdict(list)
        rare: set[str] = set()
        for word in content(text):
            nodes = self._nodes.get(word, ())
            for node in nodes:
                scores[node] += 1 / len(nodes)
                matched[node].append(word)
                if len(nodes) <= self._common:
                    rare.add(node)
        return scores, matched, rare

    def topics(self, text: str) -> list[DailyTopic]:
        """Two shared words, one of them uncommon in the syllabus."""
        scores, matched, rare = self._scores(text)
        good = [node for node in rare if len(matched[node]) >= 2]
        good.sort(key=lambda node: (-len(matched[node]), -scores[node], node))
        return [
            DailyTopic(node_id=node, title=self.titles[node], matched_words=matched[node], by="rules")
            for node in good[:MAX_TOPICS]
        ]

    def candidates(self, text: str, limit: int) -> list[tuple[str, str]]:
        scores, _, _ = self._scores(text)
        best = sorted(scores, key=lambda node: (-scores[node], node))[:limit]
        return [(node, self.titles[node]) for node in best]


def day_bounds(first: date, last: date) -> tuple[str, str]:
    """UTC text bounds of whole IST days, `last` included."""
    start = datetime.combine(first, time.min, tzinfo=IST)
    end = datetime.combine(last, time.min, tzinfo=IST) + timedelta(days=1)
    return tuple(at.astimezone(UTC).isoformat(timespec="seconds") for at in (start, end))


def newest_day(conn: sqlite3.Connection, sources: dict[str, Source]) -> date | None:
    marks = ",".join("?" * len(sources))
    newest = conn.execute(
        f"select max(published_at) from practice_headline where source_id in ({marks})", tuple(sources)
    ).fetchone()[0]
    return datetime.fromisoformat(newest).astimezone(IST).date() if newest else None


def headlines(
    conn: sqlite3.Connection, sources: dict[str, Source], first: date, last: date, limit: int
) -> list[Headline]:
    marks = ",".join("?" * len(sources))
    rows = conn.execute(
        "select source_id,url_key,url,title,published_at from practice_headline "
        f"where source_id in ({marks}) and published_at>=? and published_at<? "
        "order by published_at desc,url_key,source_id limit ?",
        (*sources, *day_bounds(first, last), limit),
    ).fetchall()
    return with_details(conn, rows)


def with_details(conn: sqlite3.Connection, rows: Iterable[sqlite3.Row | dict]) -> list[Headline]:
    """Add the feed summary and the owner's topic links. Rows need source_id, url_key, url, title, date."""
    fetched = load_setting(conn, FETCHED_KEY)
    found = []
    for row in rows:
        known = fetched.get(row["source_id"])
        item = known.get(row["url_key"]) if isinstance(known, dict) else None
        summary = item.get("summary") if isinstance(item, dict) else None
        found.append(
            Headline(
                source_id=row["source_id"],
                url_key=row["url_key"],
                url=row["url"],
                title=row["title"],
                published_at=row["published_at"],
                fetched=isinstance(item, dict),
                summary=summary if isinstance(summary, str) and summary.strip() else None,
            )
        )
    links: dict[str, list[str]] = defaultdict(list)
    for row in conn.execute(
        "select l.src_id,l.dst_id from link l join syllabus_node n on n.id=l.dst_id "
        "where l.src_type=? and l.kind=? and l.dst_type='node' order by l.dst_id",
        (SOURCE_TYPE, LINK_KIND),
    ):
        links[row["src_id"]].append(row["dst_id"])
    for item in found:
        item.linked = links.get(item.key, [])
    return found


# One number, however a publisher writes it: 1,00,000 is 100000, 4.50 is 4.5, ५०० is 500.
# A dotted date or version (24.12.2026) is left alone, so its parts still compare as before.
_NUMBER = re.compile(r"[+−-]?\.?\d+(?:[.,]+\d+)*")
_QUANTITY = re.compile(
    r"[+−-]?(?:\.\d+|(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?)"
)


def _one_number(found: re.Match[str]) -> str:
    text = found.group()
    if not _QUANTITY.fullmatch(text):
        return text
    # Keep the sign attached through word tokenization, which discards punctuation.
    sign = "minus" if text.startswith(("-", "−")) else ""
    whole, _, fraction = text.lstrip("+-−").partition(".")
    fraction = "".join(str(unicodedata.digit(ch)) for ch in fraction).rstrip("0")
    whole = "".join(str(unicodedata.decimal(ch)) for ch in whole if ch != ",").lstrip("0") or "0"
    return sign + (f"{whole}p{fraction}" if fraction else whole)


class _Words:
    def __init__(self, title: str) -> None:
        self.ambiguous = tuple(m[0] for m in _NUMBER.finditer(title) if not _QUANTITY.fullmatch(m[0]))
        title = _NUMBER.sub(_one_number, title)
        raw = words(title)
        self.numbers = {w for w in raw if any(ch.isdigit() for ch in w)}
        self.against = bool(_NO & set(raw))
        self.all = {"approve" if w in _YES else w for w in content(title)} - _NO
        capitals = re.findall(r"\b[A-Z][\w’'-]*", title)
        self.names = {w for name in capitals for w in content(name)} - _YES - _NO


def _same_story(a: _Words, b: _Words) -> bool:
    if a.ambiguous != b.ambiguous:
        return False
    if not (a.numbers <= b.numbers or b.numbers <= a.numbers) or a.against != b.against:
        return False
    shared = len(a.all & b.all)
    if shared < 4:
        return False
    only_a, only_b = a.all - b.all, b.all - a.all
    if not only_a or not only_b:  # one headline is the other with more detail
        return shared / max(len(a.all), len(b.all)) >= 0.4
    if only_a & a.names and only_b & b.names:  # "… in Kerala" and "… in Assam"
        return False
    # One changed word can be the subject ("talks on trade", "talks on defence"), so be strict here.
    return shared >= 7 and shared / min(len(a.all), len(b.all)) >= 0.85


def merge(items: list[Headline]) -> list[Story]:
    """Compared with the first headline of each story only, so small differences cannot add up."""
    groups: list[tuple[_Words, list[Headline]]] = []
    for item in items:
        mine = _Words(item.title)
        for theirs, members in groups:
            if _same_story(theirs, mine):
                members.append(item)
                break
        else:
            groups.append((mine, [item]))
    stories = []
    for _, members in groups:
        lead = next((item for item in members if item.summary), members[0])
        others = [item for item in members if item is not lead]
        linked = list(dict.fromkeys(node for item in members for node in item.linked))
        stories.append(Story(lead=lead, members=[lead, *others], linked=linked))
    return stories


def score(story: Story, index: SyllabusIndex) -> None:
    """Rules only. The reason always names what was found."""
    text = story.lead.text
    folded = text.casefold()
    topics = index.topics(text)
    theme = next(((name, m.group()) for name, rule in THEMES if (m := rule.search(folded))), None)
    routine = _ROUTINE.search(story.lead.title.casefold())
    publishers = len({item.source_id for item in story.members})
    if theme and topics:
        value = 4 if len(topics[0].matched_words) >= 3 else 3
        reason = f"{theme[0]}: matches your syllabus topic “{topics[0].title}”"
    elif theme:
        value, reason = 2, f"{theme[0]}: the text mentions “{theme[1]}”"
    elif topics:
        value = 2
        reason = f"Shares words with “{topics[0].title}”: {', '.join(topics[0].matched_words)}"
    else:
        value, reason = 1, "No syllabus words found by the rules"
    if routine:
        value = max(0, value - 1)
        reason = f"Looks like routine news (“{routine.group()}”)" + (f"; {reason}" if value else "")
    elif publishers > 1 and value < 3:
        value += 1
        reason += f". Reported by {publishers} publishers"
    story.topics = [topic for topic in topics if topic.node_id not in story.linked]
    story.rule_score = story.score = value
    story.reason = reason + "."
    linked = next((index.titles[node] for node in story.linked if node in index.titles), None)
    if linked:
        story.score, story.by = 4, "owner"
        story.reason = f"You linked it to “{linked}”."


class _Static:
    """Verified reading per topic, read once per request."""

    def __init__(self, conn: sqlite3.Connection, index: SyllabusIndex) -> None:
        self._conn, self._index = conn, index
        self._evidence: dict[str, dict | None] = {}
        self._books: dict[str, BookPage | None] = {}

    def weak(self, node_id: str) -> dict | None:
        """Evidence of a topic without verified reading, or below the share of its own page target."""
        if node_id not in self._evidence:
            self._evidence[node_id] = distinct_scope_coverage(self._conn, node_id)
        found = self._evidence[node_id]
        if found is None:
            return None
        low = found["sessions"] == 0 or (found["percent"] is not None and found["percent"] < WEAK_PERCENT)
        return {"verified_sessions": found["sessions"], "percent": found["percent"]} if low else None

    def _book(self, node_id: str) -> BookPage | None:
        wanted = [w for w in content(self._index.titles[node_id]) if len(w) > 2][:12]
        best, share = None, 0.5
        for hit in search(self._conn, " ".join(wanted), limit=20):
            inside = set(content(hit["text"]))
            held = sum(word in inside for word in wanted) / len(wanted)
            if held > share or (best is None and held == share):
                best, share = hit, held
        if best is None:
            return None
        title = self._conn.execute("select title from document where id=?", (best["document_id"],)).fetchone()
        return BookPage(document_id=best["document_id"], title=title["title"], page=best["page"])

    def gap(self, node_id: str) -> StaticGap | None:
        evidence = self.weak(node_id)
        if evidence is None or node_id not in self._index.titles:
            return None
        if node_id not in self._books:
            self._books[node_id] = self._book(node_id)
        return StaticGap(
            node_id=node_id, title=self._index.titles[node_id], book=self._books[node_id], **evidence
        )


def _weekly(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date, index: SyllabusIndex, static: _Static
) -> tuple[list[WeakTopic], int]:
    count: Counter[str] = Counter()
    unlinked = 0
    for item in headlines(conn, sources, day - timedelta(days=WEEK - 1), day, MAX_WEEK):
        count.update(item.linked)
        if not item.linked:
            alone = Story(lead=item, members=[item])
            score(alone, index)
            unlinked += alone.score >= RELEVANT
    weak = [
        WeakTopic(node_id=node, title=index.titles[node], headlines=number, **evidence)
        for node, number in count.items()
        if node in index.titles and (evidence := static.weak(node)) is not None
    ]
    weak.sort(key=lambda topic: (-topic.headlines, topic.title, topic.node_id))
    return weak[:MAX_WEAK_TOPICS], unlinked


def day_stories(
    conn: sqlite3.Connection, sources: dict[str, Source], day: date, index: SyllabusIndex
) -> list[Story]:
    """Every story of one day, most relevant first; equal ones stay newest first."""
    from jarvis.current_affairs import digest_ai

    stories = merge(headlines(conn, sources, day, day, MAX_DAY))
    for story in stories:
        score(story, index)
    digest_ai.apply(conn, stories, index)
    stories.sort(key=lambda story: -story.score)
    return stories


def rank(conn: sqlite3.Connection, rows: Iterable[sqlite3.Row | dict]) -> dict[str, tuple[int, str]]:
    """Relevance and reason per `source_id:url_key`, for a list that shows headlines one by one."""
    from jarvis.current_affairs import digest_ai

    alone = [Story(lead=item, members=[item], linked=item.linked) for item in with_details(conn, rows)]
    index = SyllabusIndex(conn)
    for story in alone:
        score(story, index)
    digest_ai.apply(conn, alone, index)
    return {story.lead.key: (story.score, story.reason) for story in alone}


def _source(sources: dict[str, Source], item: Headline) -> DailySource:
    return DailySource(
        source_id=item.source_id,
        source_name=sources[item.source_id].name,
        title=item.title,
        url=item.url,
        published_at=item.published_at,
        provenance="publisher_feed" if item.fetched else "owner_supplied_snapshot",
    )


def _snapshot(story: Story, index: SyllabusIndex) -> Snapshot:
    """Rules only, apart from lines a model wrote: those were checked against the saved summary."""
    lead = story.lead
    titles = [index.titles[node] for node in story.linked if node in index.titles]
    titles += [topic.title for topic in story.topics if topic.by == "rules"]
    matched = [word for topic in index.topics(lead.text) for word in topic.matched_words]
    return Snapshot(
        topic=newspaper_topic(lead.title, lead.summary or "", hints=titles),
        lines=story.lines or lines(lead.summary or "", lead.title),
        lines_by="ai" if story.lines else "text",
        keywords=keywords(lead.title, lead.summary or "", syllabus_words=matched),
    )


def build(conn: sqlite3.Connection, sources: dict[str, Source], day: date | None) -> DailyDigestOut:
    """Caller holds the lock."""
    from jarvis.current_affairs import pasted

    day = day or max(filter(None, (newest_day(conn, sources), pasted.newest_day(conn))), default=None)
    if day is None:
        return DailyDigestOut(
            day=None, headline_count=0, stories=[], weak_topics=[], unlinked_relevant=0, ai_pending=0
        )
    index = SyllabusIndex(conn)
    static = _Static(conn, index)
    stories = day_stories(conn, sources, day, index)
    weak, unlinked = _weekly(conn, sources, day, index, static)
    shown = [
        DailyStory(
            source_id=story.lead.source_id,
            url=story.lead.url,
            title=story.lead.title,
            published_at=story.lead.published_at,
            sources=[_source(sources, item) for item in story.members],
            relevance=story.score,
            reason=story.reason,
            relevance_by=story.by,
            rule_relevance=story.rule_score,
            in_brief=place < BRIEF_STORIES and story.score >= RELEVANT,
            publisher_summary=story.lead.summary,
            generated_summary=story.lines,
            snapshot=_snapshot(story, index),
            linked_topics=[
                DailyTopic(node_id=node, title=index.titles[node], matched_words=[], by="rules")
                for node in story.linked
                if node in index.titles
            ],
            suggested_topics=story.topics,
            read_first=[gap for node in story.linked if (gap := static.gap(node)) is not None],
        )
        for place, story in enumerate(stories)
    ]
    return DailyDigestOut(
        day=day,
        headline_count=sum(len(story.members) for story in stories),
        stories=shown,
        pasted=pasted.read(conn, day),
        weak_topics=weak,
        unlinked_relevant=unlinked,
        ai_pending=sum(not story.has_ai for story in stories),
    )
