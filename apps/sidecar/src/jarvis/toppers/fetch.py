"""Fetch one published copy transiently, to read it in the app or evaluate against it.

The PDF belongs to its publisher: bytes live only for the request that asked, are never
written to disk, cached, or shared. Only hosts already in the index are contacted, a
refusal (401/403, a sign-in wall) is reported as-is and never worked around, and the
offline switch stops the fetch like every other network call here.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable
from typing import Literal
from urllib.parse import urljoin, urlsplit

import httpx

from jarvis.toppers.catalogue import public_url
from jarvis.toppers.links import Stopped

Reason = Literal["not_served", "needs_permission", "not_a_pdf", "too_big", "no_answer"]
MAX_BYTES = 48 * 1024 * 1024  # scanned copies run large; past this, read at the publisher
DEADLINE_S = 90
REDIRECTS = 5
# Google Drive serves a file download from its own content hosts after one redirect.
DRIVE_HOSTS = ("drive.usercontent.google.com",)
_DRIVE_FILE = re.compile(r"/file/d/([\w-]{10,})")
_HEADERS = {
    "Accept": "application/pdf",
    "Accept-Encoding": "identity",
    "User-Agent": "UPSC-JARVIS/1.0 (personal study app; reads a linked copy in-app)",
}

MESSAGES: dict[Reason, str] = {
    "not_served": "The publisher no longer serves this file. You can still try it in your browser.",
    "needs_permission": (
        "The publisher would not serve this copy to the app (it may ask for a sign-in). "
        "Open it at the publisher in your browser instead."
    ),
    "not_a_pdf": "The publisher shows a web page here, not the PDF. Open it in your browser instead.",
    "too_big": "This copy is too large to read inside the app. Open it at the publisher instead.",
    "no_answer": "The publisher did not answer. It may be down, or you may be offline.",
}


class FetchError(Exception):
    def __init__(self, reason: Reason) -> None:
        super().__init__(MESSAGES[reason])
        self.reason = reason


def download_url(url: str) -> str:
    """A Drive view page is not the PDF; its download address is. Other links pass through."""
    parts = urlsplit(url)
    if parts.hostname == "drive.google.com":
        match = _DRIVE_FILE.search(parts.path)
        if match:
            return f"https://drive.google.com/uc?export=download&id={match.group(1)}"
    return url


def _allowed(url: str, known_hosts: set[str], from_drive: bool) -> bool:
    host = urlsplit(url).hostname or ""
    if not public_url(url):
        return False
    if host in known_hosts:
        return True
    return from_drive and (host in DRIVE_HOSTS or host.endswith(".googleusercontent.com"))


def fetch_pdf(
    url: str,
    known_hosts: set[str],
    blocked: Callable[[], str | None] = lambda: None,
) -> bytes:
    """The copy's PDF bytes, or FetchError/Stopped. Nothing is stored anywhere."""
    if not public_url(url) or urlsplit(url).hostname not in known_hosts:
        raise PermissionError("That address is not a known publisher.")
    from_drive = urlsplit(url).hostname == "drive.google.com"
    url = download_url(url)
    deadline = time.monotonic() + DEADLINE_S
    try:
        with httpx.Client(trust_env=False, follow_redirects=False, timeout=20) as client:
            for _ in range(REDIRECTS + 1):
                if blocked():
                    raise Stopped
                with client.stream("GET", url, headers=_HEADERS) as response:
                    if response.is_redirect:
                        url = urljoin(url, response.headers.get("location", ""))
                        if urlsplit(url).hostname == "accounts.google.com":
                            raise FetchError("needs_permission")
                        if not _allowed(url, known_hosts, from_drive):
                            raise FetchError("no_answer")
                        continue
                    if response.status_code in (401, 403):
                        raise FetchError("needs_permission")
                    if response.status_code in (404, 410):
                        raise FetchError("not_served")
                    if response.status_code != 200:
                        raise FetchError("no_answer")
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        if blocked():
                            raise Stopped
                        if time.monotonic() > deadline:
                            raise FetchError("no_answer")
                        body += chunk
                        if len(body) > MAX_BYTES:
                            raise FetchError("too_big")
                    if b"%PDF-" not in bytes(body[:1024]):
                        raise FetchError("not_a_pdf")
                    return bytes(body)
    except (httpx.HTTPError, httpx.InvalidURL) as error:
        raise FetchError("no_answer") from error
    raise FetchError("no_answer")  # redirect loop
