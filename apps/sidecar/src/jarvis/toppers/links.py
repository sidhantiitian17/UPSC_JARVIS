"""One small request to see whether a publisher still serves a copy. Only on the owner's press."""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Literal
from urllib.parse import urljoin, urlsplit

import httpx

from jarvis.toppers.catalogue import public_url

Answer = Literal["opens", "not_served", "needs_permission", "not_a_pdf", "no_answer"]
WHOLE_PAGES = ("drive.google.com", "t.me")  # these show the copy inside a web page


class Stopped(Exception):
    """The offline switch is on, or went on between two requests."""


def check(url: str, known_hosts: set[str], blocked: Callable[[], str | None] = lambda: None) -> Answer:
    host = urlsplit(url).hostname
    if not public_url(url) or host not in known_hosts:
        raise PermissionError("That address is not a known publisher.")
    deadline = time.monotonic() + 20
    try:
        with httpx.Client(trust_env=False, follow_redirects=False, timeout=10) as client:
            for _ in range(4):
                if blocked():
                    raise Stopped
                headers = {"Range": "bytes=0-1023", "Accept-Encoding": "identity"}
                with client.stream("GET", url, headers=headers) as response:
                    if response.is_redirect:
                        url = urljoin(url, response.headers.get("location", ""))
                        if urlsplit(url).hostname == "accounts.google.com":
                            return "needs_permission"
                        if not public_url(url) or urlsplit(url).hostname not in known_hosts:
                            return "no_answer"
                        continue
                    if response.status_code in (401, 403, 404, 410):
                        return "not_served"
                    if response.status_code not in (200, 206):
                        return "no_answer"
                    start = b""
                    for chunk in response.iter_bytes():
                        start += chunk
                        if len(start) >= 1024 or time.monotonic() > deadline:
                            break
                    if b"%PDF-" in start[:1024] or host in WHOLE_PAGES:
                        return "opens"
                    return "not_a_pdf"
    except (httpx.HTTPError, httpx.InvalidURL):
        return "no_answer"
    return "no_answer"
