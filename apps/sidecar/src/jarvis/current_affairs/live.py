"""One-shot retrieval of manually reviewed feeds only."""

import asyncio
from urllib.parse import urljoin

import httpx

from jarvis.current_affairs.feeds import MAX_FEED_BYTES, Entry, FeedError, Source, parse_snapshot

# Add an exact ID/URL pair only after phase acceptance, terms/robots review and owner approval.
APPROVED: dict[str, str] = {}


class Blocked(Exception):
    pass


def transport() -> httpx.AsyncBaseTransport:
    return httpx.AsyncHTTPTransport(trust_env=False)


def _unrestricted(payload: bytes) -> bool:
    # Accept only an unambiguous universal grant. Never guess about wildcard,
    # agent-specific, crawl-delay or malformed rules.
    rules = []
    for line in payload.decode("utf-8-sig").splitlines():
        line = line.partition("#")[0].strip()
        if not line:
            continue
        key, separator, value = line.partition(":")
        if not separator:
            return False
        if key.lower() != "sitemap":
            rules.append((key.lower(), value.strip()))
    return rules in (
        [("user-agent", "*"), ("allow", "/")],
        [("user-agent", "*"), ("disallow", "")],
    )


async def _download(client: httpx.AsyncClient, url: str) -> bytes:
    for attempt in range(2):
        try:
            async with client.stream("GET", url) as response:
                if response.status_code == 200:
                    if response.headers.get("content-encoding", "identity").lower() != "identity":
                        raise FeedError("compressed response")
                    payload = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(payload) + len(chunk) > MAX_FEED_BYTES:
                            raise FeedError("response too large")
                        payload.extend(chunk)
                    return bytes(payload)
                if response.status_code not in (502, 503, 504) or "retry-after" in response.headers:
                    break
        except (httpx.TimeoutException, httpx.NetworkError):
            if attempt:
                raise
        if not attempt:
            await asyncio.sleep(0.5)
    raise httpx.HTTPError("feed unavailable")


async def fetch(source: Source) -> list[Entry]:
    url = str(source.feed_url)
    if APPROVED.get(source.id) != url:
        raise Blocked
    async with (
        asyncio.timeout(15),
        httpx.AsyncClient(
            transport=transport(),
            trust_env=False,
            follow_redirects=False,
            headers={"User-Agent": "JarvisFeed/1.0", "Accept-Encoding": "identity"},
            timeout=4,
        ) as client,
    ):
        if not _unrestricted(await _download(client, urljoin(url, "/robots.txt"))):
            raise Blocked
        client.cookies.clear()
        payload = await _download(client, url)
    entries, skipped = parse_snapshot(payload, source)
    if skipped and not entries:
        raise FeedError("no valid headlines")
    return entries
