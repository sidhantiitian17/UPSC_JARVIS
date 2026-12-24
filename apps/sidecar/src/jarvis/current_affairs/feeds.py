"""Read owner-supplied RSS or Atom bytes; never open a file path or fetch a URL."""

from __future__ import annotations

import re
import unicodedata
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator

MAX_FEED_BYTES = 512 * 1024
MAX_ENTRIES = 250
MAX_TITLE_CHARS = 300
MAX_URL_CHARS = 2048
ATOM = "{http://www.w3.org/2005/Atom}"
DEFAULT_SOURCES = Path(__file__).resolve().parents[5] / "config" / "current-affairs" / "sources.yaml"
# Decode UTF-8 strictly before inspecting markup; no hidden declarations in alternative encodings.
_XML_DECLARATION = re.compile(r"<!\s*(?:DOCTYPE|ENTITY)\b", re.IGNORECASE)


class FeedError(ValueError):
    """The input is not a supported bounded feed snapshot."""


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")
    name: str = Field(min_length=1, max_length=100)
    feed_url: HttpUrl
    catalogue_url: HttpUrl
    copyright_url: HttpUrl
    article_hosts: tuple[str, ...] = Field(min_length=1)
    article_paths: tuple[str, ...] = Field(min_length=1)

    @field_validator("feed_url", "catalogue_url", "copyright_url")
    @classmethod
    def source_link_is_https(cls, url: HttpUrl) -> HttpUrl:
        if url.scheme != "https" or url.username is not None or url.password is not None:
            raise ValueError("source metadata requires a credential-free HTTPS URL")
        return url


class Registry(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    sources: tuple[Source, ...] = Field(min_length=1)


def load_sources(path: Path = DEFAULT_SOURCES) -> dict[str, Source]:
    registry = Registry.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))
    by_id = {source.id: source for source in registry.sources}
    if len(by_id) != len(registry.sources):
        raise ValueError("duplicate current-affairs source id")
    return by_id


@dataclass(frozen=True)
class Entry:
    title: str
    url: str
    url_key: str
    published_at: str


class _TitleText(HTMLParser):
    """Read inline title text without preserving HTML or loading any subresources."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.hidden is None and tag in {"script", "style"}:
            self.hidden = tag

    def handle_endtag(self, tag: str) -> None:
        if self.hidden == tag:
            self.hidden = None

    def handle_data(self, data: str) -> None:
        if self.hidden is None:
            self.parts.append(data)


def _clean_title(raw: str) -> str:
    parser = _TitleText()
    parser.feed(raw)
    parser.close()
    visible = "".join(
        ch
        for part in parser.parts
        for ch in part
        if ch.isspace() or not unicodedata.category(ch).startswith("C")
    )
    return " ".join(visible.split())[:MAX_TITLE_CHARS].rstrip()


def canonical_article_url(source: Source, raw: str) -> tuple[str, str] | None:
    url = raw.strip()
    if not url or len(url) > MAX_URL_CHARS or any(ch.isspace() or ord(ch) < 32 for ch in url):
        return None
    if "\\" in url:
        return None
    try:
        parsed = urlsplit(url)
        # Exact netloc comparison also refuses userinfo, ports, suffix aliases and empty hosts.
        host = parsed.netloc.lower()
        if (
            parsed.scheme != "https"
            or host not in source.article_hosts
            or parsed.path not in source.article_paths
        ):
            return None
    except ValueError:
        return None
    clean = urlunsplit(("https", host, parsed.path, parsed.query, ""))
    # The source registry intentionally pairs its www and apex first-party article URLs.
    key = urlunsplit(("https", source.article_hosts[0], parsed.path, parsed.query, ""))
    return clean, key


def _timestamp(raw: str, atom: bool) -> str | None:
    try:
        published = datetime.fromisoformat(raw) if atom else parsedate_to_datetime(raw)
        if published.tzinfo is None:
            return None
        return published.astimezone(UTC).isoformat(timespec="seconds")
    except (ValueError, OverflowError, TypeError):
        return None


def _text(element: ET.Element, tag: str) -> str:
    node = element.find(tag)
    return "" if node is None else "".join(node.itertext()).strip()


def _entry(tree: ET.Element, source: Source, atom: bool) -> Entry | None:
    if atom:
        title = _text(tree, ATOM + "title")
        link = next(
            (
                el.get("href", "")
                for el in tree.findall(ATOM + "link")
                if el.get("rel", "alternate") == "alternate"
            ),
            "",
        )
        # Atom updated timestamps are not publication dates.
        date_value = _text(tree, ATOM + "published")
    else:
        title = _text(tree, "title")
        link = _text(tree, "link")
        date_value = _text(tree, "pubDate")
    title = _clean_title(title)
    urls = canonical_article_url(source, link)
    published_at = _timestamp(date_value, atom)
    if not title or urls is None or published_at is None:
        return None
    return Entry(title=title, url=urls[0], url_key=urls[1], published_at=published_at)


def parse_snapshot(payload: bytes, source: Source) -> tuple[list[Entry], int]:
    if len(payload) > MAX_FEED_BYTES:
        raise FeedError("snapshot exceeds 512 KiB")
    try:
        xml = payload.decode("utf-8-sig")
    except UnicodeError as ex:
        raise FeedError("snapshot must be UTF-8 XML") from ex
    if _XML_DECLARATION.search(xml):
        raise FeedError("DTD and entity declarations are not supported")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as ex:
        raise FeedError("snapshot is not well-formed XML") from ex
    atom = root.tag == ATOM + "feed"
    if atom:
        nodes = root.findall(ATOM + "entry")
    elif root.tag == "rss" and root.get("version") == "2.0" and root.find("channel") is not None:
        nodes = root.findall("channel/item")
    else:
        raise FeedError("snapshot must be RSS 2.0 or Atom 1.0")
    if len(nodes) > MAX_ENTRIES:
        raise FeedError("snapshot has more than 250 entries")
    entries = [entry for node in nodes if (entry := _entry(node, source, atom)) is not None]
    return entries, len(nodes) - len(entries)
