"""One official metadata-only YouTube search. No playback, downloads or LLM use."""

from __future__ import annotations

import json
import re
from time import monotonic
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict

SEARCH_URL = "https://youtube.googleapis.com/youtube/v3/search"
SECRET_NAME = "youtube_lecture_search_key"
MAX_RESULTS = 6
MAX_BYTES = 64 * 1024
Language = Literal["en", "hi"]


class SearchUnavailable(RuntimeError):
    """Safe fixed error; never embeds the provider body, URL or credential."""


class LectureHit(BaseModel):
    model_config = ConfigDict(frozen=True)
    video_id: str
    title: str
    channel: str


def valid_key(value: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9_-]{16,128}", value) is not None


def _parse(data: bytes) -> list[LectureHit]:
    try:
        rows = json.loads(data)["items"]
        if not isinstance(rows, list) or len(rows) > MAX_RESULTS:
            raise ValueError
        hits = []
        for item in rows:
            video = item["id"]["videoId"]
            title = item["snippet"]["title"]
            channel = item["snippet"]["channelTitle"]
            if (
                not isinstance(video, str)
                or re.fullmatch(r"[A-Za-z0-9_-]{11}", video) is None
                or not isinstance(title, str)
                or not 1 <= len(title) <= 300
                or not isinstance(channel, str)
                or not 1 <= len(channel) <= 200
            ):
                raise ValueError
            # Reject invalid Unicode rather than replacing API result text.
            title.encode("utf-8", errors="strict")
            channel.encode("utf-8", errors="strict")
            hits.append(LectureHit(video_id=video, title=title, channel=channel))
        return hits
    except (ValueError, KeyError, TypeError, RecursionError):
        raise SearchUnavailable("YouTube returned invalid search metadata") from None


def fetch(
    key: str,
    url: str,
    params: dict[str, str | int],
    *,
    limit: int = MAX_BYTES,
    transport: httpx.BaseTransport | None = None,
) -> bytes:
    """One bounded GET of public metadata from the official API, with the owner's key."""
    deadline = monotonic() + 12
    try:
        with httpx.Client(follow_redirects=False, transport=transport, timeout=8) as client:
            with client.stream(
                "GET",
                url,
                params=params,
                headers={"x-goog-api-key": key, "Accept-Encoding": "identity", "Accept": "application/json"},
            ) as response:
                if response.status_code != 200:
                    raise SearchUnavailable("YouTube search unavailable; check access and quota")
                if (
                    response.headers.get("content-encoding", "identity").lower() != "identity"
                    or response.headers.get("content-type", "").split(";")[0].strip().lower()
                    != "application/json"
                ):
                    raise SearchUnavailable("YouTube returned invalid search metadata")
                size = response.headers.get("content-length")
                if size is not None and (re.fullmatch(r"[0-9]{1,10}", size) is None or int(size) > limit):
                    raise SearchUnavailable("YouTube response exceeds the metadata limit")
                body = bytearray()
                for chunk in response.iter_bytes():
                    if len(body) + len(chunk) > limit or monotonic() > deadline:
                        raise SearchUnavailable("YouTube response exceeds the metadata limit")
                    body.extend(chunk)
                if monotonic() > deadline or (size is not None and int(size) != len(body)):
                    raise SearchUnavailable("YouTube response incomplete or late")
    except (httpx.HTTPError, ImportError):
        # Do not bypass configured proxy dependencies or carry HTTP exception details into logs.
        raise SearchUnavailable("YouTube connection unavailable") from None
    return bytes(body)


def search(
    key: str, query: str, language: Language, *, transport: httpx.BaseTransport | None = None
) -> list[LectureHit]:
    if not valid_key(key) or not 1 <= len(query.encode("utf-8")) <= 256 or language not in ("en", "hi"):
        raise SearchUnavailable("Invalid local search configuration")
    params = {
        "part": "snippet",
        "type": "video",
        "maxResults": MAX_RESULTS,
        "order": "relevance",
        "q": query,
        "relevanceLanguage": language,
        "safeSearch": "strict",
        "fields": "items(id/videoId,snippet(title,channelTitle))",
    }
    return _parse(fetch(key, SEARCH_URL, params, transport=transport))
