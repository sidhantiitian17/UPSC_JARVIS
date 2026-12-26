"""Check owner-enabled publisher feeds. Everything is off until the owner turns a source on.

Network work never holds the app lock. Each source has its own consent, status and error, so one
broken publisher cannot block another. Only titles, links, dates and the feed's own summary are kept.
"""

from __future__ import annotations

import ipaddress
import re
import socket
import sqlite3
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import TYPE_CHECKING
from urllib.parse import urljoin, urlsplit
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.current_affairs import notices, tracker
from jarvis.current_affairs.feeds import (
    BILL_NAME,
    MAX_FEED_BYTES,
    MAX_PAGE_BYTES,
    Entry,
    FeedError,
    PageLink,
    Source,
    parse_links,
    parse_listing,
    parse_snapshot,
)
from jarvis.current_affairs.service import insert_entries, remember_fetched
from jarvis.syllabus.active_ontology import authority_write

if TYPE_CHECKING:
    from jarvis.state import AppState

KEY = notices.LIVE_KEY
AGENT = "UPSC-JARVIS"
USER_AGENT = f"{AGENT}/0.1 (personal study reader)"
MAX_ROBOTS_BYTES = 512 * 1024
MAX_REDIRECTS = 3
STEP_TIMEOUT = 8.0
TOTAL_TIMEOUT = 25.0
RETRY_PAUSES = (1, 2)
DAY = timedelta(days=1)
MANUAL_GAP = timedelta(minutes=1)
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


class FetchError(Exception):
    """A plain-language reason the owner can read; `retry` marks a passing failure."""

    def __init__(self, message: str, *, retry: bool = False, wait: timedelta | None = None) -> None:
        super().__init__(message)
        self.retry = retry
        self.wait = wait


@dataclass(frozen=True)
class Fetched:
    body: bytes | None  # None: the publisher says nothing changed
    etag: str | None = None
    last_modified: str | None = None


def system_resolver(host: str) -> list[str]:
    found = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    # Prefer IPv4: many home networks advertise IPv6 without carrying it.
    ordered = sorted(found, key=lambda row: row[0] != socket.AF_INET)
    return list(dict.fromkeys(str(row[4][0]) for row in ordered))


def _public(raw: str) -> bool:
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        return False
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        elif address in _NAT64:
            address = ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
        elif address.sixtofour is not None or address.teredo is not None:
            return False
    return address.is_global and not address.is_multicast


def robots_allow(text: str, path: str) -> bool:
    """RFC 9309: the most specific matching rule wins and Allow wins a tie."""
    groups: list[tuple[list[str], list[tuple[bool, str]]]] = []
    open_agents = False
    for raw in text.splitlines():
        name, colon, value = raw.split("#", 1)[0].partition(":")
        name, value = name.strip().casefold(), value.strip()
        if not colon:
            continue
        if name == "user-agent":
            if not open_agents:
                groups.append(([], []))
                open_agents = True
            groups[-1][0].append(value.casefold())
        elif name in ("allow", "disallow") and groups:
            open_agents = False
            if value:
                groups[-1][1].append((name == "allow", value))
    wanted = AGENT.casefold()
    own = [group for group in groups if wanted in group[0]] or [group for group in groups if "*" in group[0]]
    best, allowed = -1, True
    for _agents, rules in own:
        for allow, pattern in rules:
            if len(pattern) < best or (len(pattern) == best and not allow):
                continue
            if _robots_match(pattern, path):
                best, allowed = len(pattern), allow
    return bool(groups) and allowed


def _robots_match(pattern: str, path: str) -> bool:
    end = pattern.endswith("$")
    pieces = (pattern[:-1] if end else pattern).split("*")
    if not path.startswith(pieces[0]):
        return False
    at = len(pieces[0])
    # Plain left-to-right search, so a hostile pattern cannot cause regex backtracking.
    for piece in pieces[1:-1]:
        found = path.find(piece, at)
        if found < 0:
            return False
        at = found + len(piece)
    if len(pieces) == 1:
        return not end or at == len(path)
    last = pieces[-1]
    if end:
        return path.endswith(last) and len(path) - len(last) >= at
    return path.find(last, at) >= 0


class Fetcher:
    """One bounded HTTPS client. It connects to the exact address it checked, never to a new lookup."""

    def __init__(
        self,
        *,
        transport: httpx.BaseTransport | None = None,
        resolver: Callable[[str], list[str]] = system_resolver,
        sleep: Callable[[float], object] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._transport = transport
        self._resolve = resolver
        self._sleep = sleep
        self._clock = clock

    def get(
        self,
        source: Source,
        etag: str | None,
        last_modified: str | None,
        *,
        before_dispatch: Callable[[], None] | None = None,
    ) -> Fetched:
        if source.feed_url is None or source.kind == "manual":
            raise FetchError("This source is a manual link.")
        admit = before_dispatch or (lambda: None)
        admit()
        deadline = self._clock() + TOTAL_TIMEOUT
        conditions = {}
        if etag:
            conditions["If-None-Match"] = etag
        if last_modified:
            conditions["If-Modified-Since"] = last_modified
        # trust_env off: a proxy variable would bypass the address check below.
        with httpx.Client(
            transport=self._transport, trust_env=False, follow_redirects=False, timeout=STEP_TIMEOUT
        ) as client:
            for pause in (*RETRY_PAUSES, None):
                try:
                    return self._visit(client, source, conditions, deadline, admit)
                except FetchError as exc:
                    if not exc.retry or pause is None or self._clock() + pause >= deadline:
                        raise
                    admit()  # do not retry after the owner switches offline
                    self._sleep(pause)
        raise AssertionError("unreachable")

    def _visit(
        self,
        client: httpx.Client,
        source: Source,
        conditions: dict[str, str],
        deadline: float,
        admit: Callable[[], None],
    ) -> Fetched:
        limit = MAX_PAGE_BYTES if source.kind == "page" else MAX_FEED_BYTES
        url = str(source.feed_url)
        checked: dict[str, str] = {}
        for _hop in range(MAX_REDIRECTS + 1):
            host, path = _allowed(url, source)
            if host not in checked:
                checked[host] = self._robots(client, source, host, deadline, admit)
            if not robots_allow(checked[host], path):
                raise FetchError("The publisher's robots.txt does not allow this address.")
            status, headers, body = self._request(client, url, conditions, limit, deadline, admit)
            if status in _REDIRECTS:
                url = urljoin(url, headers.get("location", ""))
                continue
            if status == 304 and conditions:
                return Fetched(None)
            _raise_for(status, headers)
            if source.kind == "page" and _captcha(body):
                raise FetchError(
                    "The publisher answered with a CAPTCHA. The check stops here; open the page yourself.",
                    wait=DAY,
                )
            return Fetched(body, headers.get("etag", "")[:200], headers.get("last-modified", "")[:100])
        raise FetchError("Too many redirects.")

    def _robots(
        self,
        client: httpx.Client,
        source: Source,
        host: str,
        deadline: float,
        admit: Callable[[], None],
    ) -> str:
        url = f"https://{host}/robots.txt"
        for _hop in range(MAX_REDIRECTS + 1):
            _allowed(url, source)
            status, headers, body = self._request(client, url, {}, MAX_ROBOTS_BYTES, deadline, admit)
            if status in _REDIRECTS:
                url = urljoin(url, headers.get("location", ""))
                continue
            if status in (404, 410):
                # RFC 9309: no robots.txt served states no restriction. A malformed or
                # disallowing file, and 401/403/429/5xx, still stop the check below.
                return "User-agent: *\nAllow: /"
            if status != 200:
                raise FetchError(
                    f"The publisher's robots.txt could not be read (HTTP {status}).",
                    retry=status >= 500,
                    wait=timedelta(hours=1) if status in (403, 429) else None,
                )
            return body.decode("utf-8", errors="replace").removeprefix("\ufeff")
        raise FetchError("Too many redirects.")

    def _request(
        self,
        client: httpx.Client,
        url: str,
        extra: dict[str, str],
        limit: int,
        deadline: float,
        admit: Callable[[], None],
    ) -> tuple[int, httpx.Headers, bytes]:
        target = httpx.URL(url)
        host = target.host
        admit()  # DNS is external network work too.
        try:
            addresses = self._resolve(host)
        except OSError as exc:
            raise FetchError(
                "The publisher's address could not be found. Are you online?", retry=True
            ) from exc
        if not addresses or not all(_public(address) for address in addresses):
            raise FetchError("Refused: the publisher's name points to a private or unknown address.")
        headers = {
            "Host": host,
            "User-Agent": USER_AGENT,
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/html, */*;q=0.1",
            "Accept-Encoding": "identity",
            **extra,
        }
        failure: httpx.HTTPError | None = None
        for address in addresses[:2]:
            # The name still decides the TLS certificate check; only the lookup is pinned.
            request = client.build_request(
                "GET", target.copy_with(host=address), headers=headers, extensions={"sni_hostname": host}
            )
            request.extensions["timeout"] = httpx.Timeout(
                max(0.1, min(STEP_TIMEOUT, deadline - self._clock()))
            ).as_dict()
            # The owner can toggle offline during DNS, a retry pause, a prior
            # response, a redirect, or the previous address attempt. Recheck at
            # the actual dispatch boundary, not just once for the whole feed.
            admit()
            try:
                response = client.send(request, stream=True)
                try:
                    return response.status_code, response.headers, self._body(response, limit, deadline)
                finally:
                    response.close()
            except httpx.HTTPError as exc:
                failure = exc
            if self._clock() >= deadline:
                break
        raise FetchError("Could not connect to the publisher.", retry=True) from failure

    def _body(self, response: httpx.Response, limit: int, deadline: float) -> bytes:
        if response.status_code != 200:
            return b""
        if response.headers.get("content-encoding", "identity").strip().lower() not in ("", "identity"):
            raise FetchError("The publisher sent compressed data that was not asked for.")
        body = bytearray()
        for chunk in response.iter_raw():
            if len(body) + len(chunk) > limit:
                raise FetchError("The publisher's answer is too large.")
            body.extend(chunk)
            if self._clock() >= deadline:
                raise FetchError("The publisher took too long to answer.")
        return bytes(body)


def _allowed(url: str, source: Source) -> tuple[str, str]:
    refused = FetchError("Refused: the publisher sent the check to an address that is not allowed.")
    if len(url) > 2048 or "\\" in url or any(ord(ch) <= 32 for ch in url):
        raise refused
    try:
        parts = urlsplit(url)
    except ValueError:
        raise refused from None
    # Exact netloc: also refuses user info, ports and look-alike suffixes.
    if parts.scheme != "https" or parts.netloc.lower() not in source.fetch_hosts:
        raise refused
    return parts.netloc.lower(), (parts.path or "/") + (f"?{parts.query}" if parts.query else "")


_CAPTCHA = (
    b"g-recaptcha",
    b"h-captcha",
    b"hcaptcha",
    b"verify you are human",
    b"are you a robot",
    b"complete the captcha",
    b"captcha verification",
)


def _captcha(body: bytes) -> bool:
    lowered = body[:65536].lower()
    return (
        any(marker in lowered for marker in _CAPTCHA)
        or b"<title" in lowered
        and b"captcha" in lowered.split(b"</title>", 1)[0]
    )


def _raise_for(status: int, headers: httpx.Headers) -> None:
    if status == 200:
        return
    wait = _retry_after(headers.get("retry-after")) if status in (429, 503) else None
    raise FetchError(
        f"The publisher answered with HTTP {status}.",
        retry=wait is None and status in (500, 502, 503, 504),
        wait=wait or (timedelta(hours=1) if status in (403, 429) else None),
    )


def _retry_after(raw: str | None) -> timedelta | None:
    if not raw:
        return None
    try:
        if re.fullmatch(r"[0-9]{1,9}", raw.strip()):
            wait = timedelta(seconds=int(raw))
        else:
            wait = parsedate_to_datetime(raw) - datetime.now(UTC)
    except (ValueError, TypeError, OverflowError):
        return None
    return min(max(wait, MANUAL_GAP), 7 * DAY)


class Record(BaseModel):
    """One source's consent and last result. The grant dies with a disable, a wipe or a restore."""

    model_config = ConfigDict(extra="forbid")
    grant: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    feed_url: str | None = None  # consent covers this exact address only
    last_attempt: datetime | None = None
    last_success: datetime | None = None
    next_check: datetime | None = None
    blocked_until: datetime | None = None
    error: str | None = Field(default=None, max_length=300)
    failures: int = Field(default=0, ge=0)
    new_items: int = 0
    skipped: int = 0
    etag: str | None = None
    last_modified: str | None = None


class LiveStatus(BaseModel):
    approved: bool
    enabled: bool
    last_attempt: datetime | None
    last_success: datetime | None
    next_check: datetime | None
    error: str | None
    new_items: int
    skipped: int


class _Store(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sources: dict[str, Record] = Field(default_factory=dict)


def _load(conn: sqlite3.Connection) -> dict[str, Record]:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    try:
        return {} if row is None else _Store.model_validate_json(row[0]).sources
    except (ValidationError, ValueError, TypeError):
        return {}  # unreadable consent is no consent


def _save(conn: sqlite3.Connection, records: dict[str, Record]) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, _Store(sources=records).model_dump_json()),
    )


# Exact ID and URL pairs approved on 25 December 2026 after the publishers' terms and robots were
# read that day. Each source still stays off until the owner confirms its terms in the app, and
# robots.txt is checked on every request. PIB is pinned to Lang=1 and Regid=1; do not drift it.
# MEA is deliberately absent: no official feed could be confirmed, so it stays a manual link.
APPROVED: dict[str, str] = {
    "pib-press-releases": "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1",
    "prs-bills": "https://prsindia.org/billtrack/field_bill_category/all",
    "rbi-press-releases": "https://rbi.org.in/pressreleases_rss.xml",
    "down-to-earth": "https://www.downtoearth.org.in/feed",
    "upsc-whats-new": "https://www.upsc.gov.in/whats-new",
    "niti-aayog": "https://www.niti.gov.in/all-whats-new",
    "isro": "https://www.isro.gov.in/Archives.html",
    "dst": "https://dst.gov.in/press-release/all",
    "moefcc": "https://moef.gov.in/",
    "law-commission": "https://lawcommissionofindia.nic.in/notice-category/whats-new/",
    "supreme-court": "https://www.sci.gov.in/all-updates/",
    "economic-survey": "https://www.indiabudget.gov.in/economicsurvey/",
    "union-budget": "https://www.indiabudget.gov.in/",
}


def _approved(source: Source) -> bool:
    return source.kind != "manual" and APPROVED.get(source.id) == str(source.feed_url)


def _granted(source: Source | None, record: Record | None) -> bool:
    return (
        source is not None
        and _approved(source)
        and record is not None
        and record.grant is not None
        and record.feed_url == str(source.feed_url)
    )


def _utc(now: datetime) -> datetime:
    return now.astimezone(UTC).replace(microsecond=0)


def statuses(conn: sqlite3.Connection, sources: dict[str, Source]) -> dict[str, LiveStatus]:
    records = _load(conn)
    result = {}
    for ident, source in sources.items():
        record = records.get(ident, Record())
        enabled = _granted(source, record)
        shown = record.model_dump(include=set(LiveStatus.model_fields) - {"enabled", "approved"})
        if not enabled:
            shown["next_check"] = None
        result[ident] = LiveStatus(approved=_approved(source), enabled=enabled, **shown)
    return result


def set_enabled(conn: sqlite3.Connection, source: Source, enabled: bool, terms_read: bool) -> None:
    if enabled and source.kind == "manual":
        raise ValueError("This source is a manual link: its feed address or terms could not be confirmed.")
    if enabled and not _approved(source):
        raise ValueError("Publisher review and owner approval are required for this address.")
    if enabled and not terms_read:
        raise ValueError("Open the publisher's terms and confirm that you read them first.")
    with authority_write(conn):
        records = _load(conn)
        old = records.get(source.id, Record())
        if enabled and _granted(source, old):
            return
        records[source.id] = old.model_copy(
            update={
                "grant": uuid4().hex if enabled else None,
                "feed_url": str(source.feed_url) if enabled else None,
                "next_check": None,
                "error": None,
                "failures": 0,
                "etag": None,
                "last_modified": None,
            }
        )
        _save(conn, records)


class Busy(RuntimeError):
    """A check is already running."""


class LiveChecks:
    """Run checks only on request; save each source separately under the app lock."""

    def __init__(
        self,
        state: AppState,
        sources: dict[str, Source],
        now: Callable[[], datetime],
        build: Callable[[], Fetcher],
    ) -> None:
        self._state = state
        self._sources = sources
        self._now = now
        self._build = build
        self._running = threading.Lock()

    def check_now(self, source_id: str | None = None) -> None:
        now = _utc(self._now())

        def wanted(record: Record) -> bool:
            just_checked = record.last_attempt is not None and (
                timedelta(0) <= now - record.last_attempt < MANUAL_GAP
            )
            blocked = record.blocked_until is not None and now < record.blocked_until <= now + 7 * DAY
            return not just_checked and not blocked

        self._run(wanted, source_id)

    def _run(self, wanted: Callable[[Record], bool], only: str | None = None) -> None:
        if self._state.ai_policy.network_blocked():
            return  # M16.6: the offline switch stops non-AI network work too
        if not self._running.acquire(blocking=False):
            raise Busy("A check is already running.")
        try:
            with self._state.lock:
                records = _load(self._state.conn)
            jobs = [
                (self._sources[ident], record)
                for ident, record in records.items()
                if only in (None, ident) and _granted(self._sources.get(ident), record) and wanted(record)
            ]
            if not jobs:
                return
            with ThreadPoolExecutor(max_workers=4, thread_name_prefix="ca-live") as pool:
                list(pool.map(self._check, *zip(*jobs, strict=True)))
        finally:
            self._running.release()

    def _check(self, source: Source, record: Record) -> None:
        failure: FetchError | None = None
        items: list[Entry] | list[PageLink] = []
        fetched, skipped = Fetched(None), 0

        def admit() -> None:
            # Linearize admission against current settings, without holding the
            # app lock while a network response is in flight.
            with self._state.lock:
                if self._state.ai_policy.network_blocked():
                    raise FetchError("The offline switch is on. No further publisher requests are allowed.")
                current = _load(self._state.conn).get(source.id)
                if not _granted(source, current) or current.grant != record.grant:
                    raise FetchError("Publisher consent changed. No further publisher requests are allowed.")

        try:
            fetched = self._build().get(source, record.etag, record.last_modified, before_dispatch=admit)
            admit()  # do not import a response fetched before a revocation while it was in flight
            if fetched.body is not None:
                if source.kind == "page" and source.role == "news":
                    items, skipped = parse_listing(fetched.body, source)
                elif source.kind == "page":
                    items = parse_links(fetched.body, source)
                else:
                    items, skipped = parse_snapshot(fetched.body, source)
                if not items:
                    failure = FetchError(
                        "The publisher answered, but nothing had a usable title, link and date."
                        if source.kind == "feed"
                        else "The page opened, but no matching links were found. Its layout may have changed."
                    )
        except FetchError as exc:
            failure = exc
        except FeedError as exc:
            failure = FetchError(f"The publisher's answer could not be read: {exc}.")
        except Exception as exc:  # one faulty publisher must never stop the other checks
            failure = FetchError(f"The check failed ({type(exc).__name__}).")
        try:
            with self._state.lock:
                self._store(source, record, fetched, items, skipped, failure)
        except (sqlite3.Error, RuntimeError, ValueError):
            pass  # nothing was saved; the source stays due and its last result stays visible

    def _store(
        self,
        source: Source,
        started: Record,
        fetched: Fetched,
        items: list[Entry] | list[PageLink],
        skipped: int,
        failure: FetchError | None,
    ) -> None:
        conn, now = self._state.conn, _utc(self._now())
        with authority_write(conn):
            records = _load(conn)
            current = records.get(source.id)
            if not _granted(source, current) or current.grant != started.grant:
                return  # switched off, changed or wiped while the request was open
            # `_check` holds state.lock throughout this transaction. A toggle
            # during parsing must not admit downloaded content after offline.
            if self._state.ai_policy.network_blocked():
                failure = FetchError("The offline switch is on. The publisher response was not saved.")
                skipped = 0
            new = 0
            if failure is None and items:
                new = _keep(conn, source, items, now)
            if failure is None:
                update = {
                    "last_success": now,
                    "failures": 0,
                    "error": None,
                    "next_check": now + DAY * source.check_every_days,
                }
                update |= {"new_items": new, "skipped": skipped, "blocked_until": None}
                if fetched.body is not None:
                    update |= {"etag": fetched.etag or None, "last_modified": fetched.last_modified or None}
            else:
                failures = current.failures + 1
                wait = max(
                    min(timedelta(hours=1) * 2 ** min(failures - 1, 5), DAY), failure.wait or MANUAL_GAP
                )
                update = {"failures": failures, "error": str(failure)[:300], "next_check": now + wait}
                update |= {"new_items": 0, "skipped": skipped}
                update["blocked_until"] = now + failure.wait if failure.wait else None
            records[source.id] = current.model_copy(update={"last_attempt": now, **update})
            _save(conn, records)


def _keep(
    conn: sqlite3.Connection, source: Source, items: list[Entry] | list[PageLink], now: datetime
) -> int:
    seen = now.isoformat()
    if source.role == "notices":
        return notices.add_unconfirmed(conn, [(item.title, item.url, item.label) for item in items], seen)
    if source.kind == "page" and source.role != "news":
        found = [
            (item.url, item.url_key, item.title, None, item.row_context,
             item.house_candidate, item.status_candidate)
            for item in items
        ]  # fmt: skip
        return tracker.suggest_bills(conn, source.id, found, seen)
    new = insert_entries(conn, source.id, items, publisher=True)
    remember_fetched(conn, source.id, items, seen)
    bills = [
        (e.url, e.url_key, e.title, e.published_at, "", None, None)
        for e in items if BILL_NAME.search(e.title)
    ]  # fmt: skip
    tracker.suggest_bills(conn, source.id, bills, seen)
    return new
