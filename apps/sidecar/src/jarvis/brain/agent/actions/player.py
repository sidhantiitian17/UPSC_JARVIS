"""The in-app YouTube and YouTube Music player. The desktop window owns it, so these steps only ask.

What the player finds is shown to the owner in the chat and is never returned to the model. A lecture still
stays locked until the lecture gate approves it; no action here can do that.
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from jarvis import lecture_feed
from jarvis.brain.agent.registry import (
    Action,
    ActionError,
    Closed,
    Context,
    Effect,
    Outcome,
    Registry,
    Risk,
)

Source = Literal["youtube", "music"]
CALM_MUSIC = "instrumental study music"


class Empty(Closed):
    pass


class Find(Closed):
    source: Source = "youtube"
    query: str = Field(
        default="", max_length=150, description="Words to look for. Empty: today's topic, or calm study music"
    )


class Song(Closed):
    query: str = Field(default="", max_length=150, description="Song or artist. Empty: go on with the music")


class Open(Closed):
    """One result of the last search by its place in the list, or a video by its id."""

    pick: int | None = Field(default=None, ge=1, le=12)
    source: Source = "youtube"
    video_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{11}$")

    @model_validator(mode="after")
    def one_reference(self):
        if (self.pick is None) == (self.video_id is None):
            raise ValueError("Give either pick or video_id.")
        if self.video_id and self.source == "music":
            raise ValueError("Open a song by its place in the results. A video_id opens as a lecture.")
        return self


class Control(Closed):
    op: Literal["play", "pause", "next"]


def _player(summary: str, **fields: object) -> Outcome:
    return Outcome(summary, effects=[Effect(type="player", **fields)])


def _find(ctx: Context, args: Find) -> Outcome:
    query = " ".join(args.query.split())
    if not query and args.source == "music":
        query = CALM_MUSIC
    elif not query:
        topics = lecture_feed.todays_topics(ctx.state)
        if not topics:
            raise ActionError("Today has no plan, so say which topic the lecture should be on.")
        query = topics[0].title[:150]
    if args.source == "youtube" and "upsc" not in query.casefold():
        query += " UPSC lecture"
    where = "YouTube" if args.source == "youtube" else "YouTube Music"
    return _player(f"Asked {where} for “{query}”", op="search", source=args.source, query=query)


def _song(_: Context, args: Song) -> Outcome:
    query = " ".join(args.query.split())
    summary = f"Asked YouTube Music to play “{query}”" if query else "Asked the player for music"
    return _player(summary, op="start" if query else "music", source="music", query=query or CALM_MUSIC)


def _open(_: Context, args: Open) -> Outcome:
    if args.pick:
        return _player(f"Asked the player for result {args.pick}", op="open", pick=args.pick)
    return _player("Asked the player for that video", op="open", source=args.source, video_id=args.video_id)


def _control(_: Context, args: Control) -> Outcome:
    words = {"play": "Asked the player to play", "pause": "Asked the player to pause"}
    return _player(words.get(args.op, "Asked the player for the next one"), op=args.op)


def _now(_: Context, __: Empty) -> Outcome:
    return _player("Asked the player what is on", op="now")


def _feed(ctx: Context, _: Empty) -> Outcome:
    feed = lecture_feed.view(ctx.state, shorts=False)
    lines = [f"[{i.video_id}] {i.title[:160]} ({i.channel[:60]}): {i.why}" for i in feed.items]
    if not lines:
        return Outcome(feed.problem or "Today's feed is empty. Prepare it on the YouTube tab.")
    return Outcome(f"{len(lines)} checked lectures in today's feed", lines)


def register(registry: Registry) -> None:
    for action in (
        Action(
            "player.search",
            "Search the player",
            "Search YouTube lectures or YouTube Music. The owner sees the results in the chat and picks one; "
            "you do not see them.",
            Risk.REVERSIBLE,
            Find,
            _find,
            ui_only=True,
        ),
        Action(
            "player.music",
            "Play music",
            "Play the first YouTube Music result for a song, or go on with the current music.",
            Risk.REVERSIBLE,
            Song,
            _song,
            ui_only=True,
        ),
        Action(
            "player.open",
            "Open a video or song",
            "Open a result of the last search by its number, or a video id from lecture.feed. A lecture "
            "stays locked until the owner approves it. With Shorts off, a Short does not open.",
            Risk.REVERSIBLE,
            Open,
            _open,
            ui_only=True,
        ),
        Action(
            "player.control",
            "Control the player",
            "Play, pause or skip what is open in the player.",
            Risk.REVERSIBLE,
            Control,
            _control,
            ui_only=True,
        ),
        Action(
            "player.now_playing",
            "Show what is playing",
            "Show the owner what the player has open. You do not see it.",
            Risk.REVERSIBLE,
            Empty,
            _now,
            ui_only=True,
            only_opens=True,
        ),
        Action(
            "lecture.feed",
            "Read today's lecture feed",
            "Lectures already checked for today's topics, with their ids.",
            Risk.READ,
            Empty,
            _feed,
            untrusted=True,
        ),
    ):
        registry.add(action)
