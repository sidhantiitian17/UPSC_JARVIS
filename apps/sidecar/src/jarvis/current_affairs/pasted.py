"""Snapshots of articles the owner pasted: the link, a few exact lines and keywords. Never the article text.

One setting row per IST day. The link is only kept and shown; nothing here opens it.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import unicodedata
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING
from urllib.parse import urlsplit, urlunsplit

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.current_affairs import digest, digest_ai
from jarvis.current_affairs.feeds import MAX_TITLE_CHARS, MAX_URL_CHARS, Source
from jarvis.current_affairs.service import load_setting, save_setting
from jarvis.current_affairs.snapshot import Snapshot, keywords, lines, newspaper_topic
from jarvis.db.migrate import transaction

if TYPE_CHECKING:
    from jarvis.state import AppState

KEY = "ca_pasted_v1:"
MAX_TEXT = 40_000
MAX_AI_TEXT = 12_000
MAX_PER_DAY = 40


class PastedError(ValueError):
    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


class PastedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date
    url: str = Field(max_length=MAX_URL_CHARS)
    title: str = Field(default="", max_length=MAX_TITLE_CHARS)
    text: str = Field(max_length=MAX_TEXT)
    use_ai: bool = False


def _clean(text: str) -> str:
    """Drop invisible characters and join lines that were only wrapped; paragraphs stay apart."""
    visible = "".join(ch for ch in text if ch == "\n" or ch.isspace() or unicodedata.category(ch)[0] != "C")
    rows = [" ".join(row.split()) for row in re.split(r"\r\n|\r|\n", visible)]
    joined = "\n".join(rows)
    return re.sub(r"(?<=[^\n.!?।:])\n(?=[a-z])", " ", re.sub(r"\n{2,}", "\n", joined)).strip()


def _address(raw: str) -> tuple[str, str]:
    """The https link without its fragment, and its host."""
    url = raw.strip()
    try:
        parts = urlsplit(url)
        host, port = parts.hostname or "", parts.port
    except ValueError:
        host, port, parts = "", None, None
    plain = not any(ch.isspace() or ord(ch) < 32 or ch == "\\" for ch in url)
    if not parts or not plain or parts.scheme != "https" or "." not in host or port or "@" in parts.netloc:
        raise PastedError("Paste the article's full link, starting with https://.")
    return urlunsplit(("https", host, parts.path, parts.query, "")), host


def _name(sources: dict[str, Source], host: str) -> str:
    return next((s.name for s in sources.values() if host in s.article_hosts), host.removeprefix("www."))


def _stored(conn: sqlite3.Connection, day: date) -> dict:
    return load_setting(conn, KEY + day.isoformat())


def _store(conn: sqlite3.Connection, day: date, stories: dict) -> None:
    if stories:
        save_setting(conn, KEY + day.isoformat(), stories)
    else:
        conn.execute("delete from setting where key=?", (KEY + day.isoformat(),))


def read(conn: sqlite3.Connection, day: date) -> list[digest.PastedStory]:
    """Newest first. An unreadable entry is left out."""
    found = []
    for item in _stored(conn, day).values():
        try:
            found.append(digest.PastedStory.model_validate(item))
        except ValidationError:
            continue
    return found[::-1]


def newest_day(conn: sqlite3.Connection) -> date | None:
    key = conn.execute("select max(key) from setting where key glob ?", (KEY + "*",)).fetchone()[0]
    try:
        return date.fromisoformat(key.removeprefix(KEY)) if key else None
    except ValueError:
        return None


def make(state: AppState, sources: dict[str, Source], body: PastedIn) -> str | None:
    """Save a snapshot made by rules, then let a model improve its lines if the owner asked for that.

    Returns why the model did not. Do not hold `state.lock`: a model may take a minute.
    """
    url, host = _address(body.url)
    text, title = _clean(body.text), " ".join(_clean(body.title).split())
    if not title:
        first, _, rest = text.partition("\n")
        if not rest or len(first) > MAX_TITLE_CHARS:
            raise PastedError("Add the headline of the article.")
        title, text = first, rest
    if len(text.split()) < 8:
        raise PastedError("Paste the text of the article too.")
    story_id = hashlib.sha256(url.encode()).hexdigest()[:16]
    with state.lock, transaction(state.conn):
        stories = _stored(state.conn, body.day)
        stories.pop(story_id, None)
        if len(stories) >= MAX_PER_DAY:
            raise PastedError(f"This date already has {MAX_PER_DAY} pasted articles. Remove one first.", 409)
        topics = digest.SyllabusIndex(state.conn).topics(f"{title}\n{text}")
        story = digest.PastedStory(
            id=story_id,
            url=url,
            title=title,
            source_name=_name(sources, host),
            snapshot=Snapshot(
                topic=newspaper_topic(title, text, hints=[topic.title for topic in topics]),
                lines=lines(text, title),
                lines_by="text",
                keywords=keywords(title, text, [word for topic in topics for word in topic.matched_words]),
            ),
            saved_at=datetime.now(UTC).isoformat(timespec="microseconds"),
        )
        _store(state.conn, body.day, {**stories, story_id: story.model_dump()})
    if not body.use_ai:
        return None
    item = digest.Headline("", "", url, title, "", False, text[:MAX_AI_TEXT])
    written, notice = digest_ai.article_lines(state, item)
    if written:
        story.snapshot.lines, story.snapshot.lines_by = written, "ai"
        with state.lock, transaction(state.conn):
            stories = _stored(state.conn, body.day)
            # Removed or pasted again during the call: that choice stands.
            if stories.get(story_id, {}).get("saved_at") == story.saved_at:
                _store(state.conn, body.day, {**stories, story_id: story.model_dump()})
    return notice


def remove(conn: sqlite3.Connection, day: date, story_id: str) -> None:
    with transaction(conn):
        stories = _stored(conn, day)
        if stories.pop(story_id, None) is not None:
            _store(conn, day, stories)


def count(conn: sqlite3.Connection) -> int:
    rows = conn.execute("select key from setting where key glob ?", (KEY + "*",)).fetchall()
    return sum(len(load_setting(conn, row[0])) for row in rows)


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (KEY + "*",))
