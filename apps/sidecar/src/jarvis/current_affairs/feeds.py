"""Source registry plus bounded RSS, Atom and link-page parsing; never opens a path or a URL."""

from __future__ import annotations

import re
import unicodedata
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Literal, Self
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

MAX_FEED_BYTES = 512 * 1024
MAX_PAGE_BYTES = 2 * 1024 * 1024
MAX_ENTRIES = 250
MAX_TITLE_CHARS = 300
MAX_SUMMARY_CHARS = 500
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
    # feed: RSS/Atom. page: one public list whose links are read. manual: a link the owner opens.
    kind: Literal["feed", "page", "manual"] = "feed"
    role: Literal["news", "bills", "notices"] = "news"
    # The publisher's terms rule out saving its feed, so not even an owner's snapshot of it is read.
    link_only: bool = False
    # The registry can never switch a source on; only the owner can, per profile.
    enabled: Literal[False] = False
    feed_url: HttpUrl | None = None
    catalogue_url: HttpUrl
    copyright_url: HttpUrl | None = None
    licence_note: str = Field(default="", max_length=300)
    fetch_hosts: tuple[str, ...] = ()
    article_hosts: tuple[str, ...] = Field(min_length=1)
    article_paths: tuple[str, ...] = ()
    article_path_prefixes: tuple[str, ...] = ()

    @field_validator("feed_url", "catalogue_url", "copyright_url")
    @classmethod
    def source_link_is_https(cls, url: HttpUrl | None) -> HttpUrl | None:
        if url is not None and (
            url.scheme != "https" or url.username is not None or url.password is not None
        ):
            raise ValueError("source metadata requires a credential-free HTTPS URL")
        return url

    @model_validator(mode="after")
    def fetchable_only_when_known(self) -> Self:
        if not self.article_paths and not self.article_path_prefixes:
            raise ValueError("a source needs article paths")
        if self.kind == "manual":
            if self.feed_url is not None or self.fetch_hosts:
                raise ValueError("a manual source is a link only")
            return self
        if self.link_only:
            raise ValueError("a link-only source must be manual")
        if self.feed_url is None or self.copyright_url is None:
            raise ValueError("a fetchable source needs its feed and terms addresses")
        if self.feed_url.port != 443:
            raise ValueError("a fetchable source uses the standard HTTPS port")
        if not self.fetch_hosts:
            object.__setattr__(self, "fetch_hosts", (self.feed_url.host,))
        if self.feed_url.host not in self.fetch_hosts:
            raise ValueError("the feed host must be on the source's own allowlist")
        return self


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
    summary: str | None = None


@dataclass(frozen=True)
class PageLink:
    """A dated headline is an Entry; a list page gives a title, a link and its row words.

    Row words are candidates read from the same table row as the link. They are
    unconfirmed publisher wording, never a verified house or legal stage.
    """

    title: str
    url: str
    url_key: str
    label: str = ""
    row_context: str = ""
    house_candidate: str | None = None
    status_candidate: str | None = None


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


def _clean_title(raw: str, limit: int = MAX_TITLE_CHARS) -> str:
    parser = _TitleText()
    parser.feed(raw)
    parser.close()
    visible = "".join(
        ch
        for part in parser.parts
        for ch in part
        if ch.isspace() or not unicodedata.category(ch).startswith("C")
    )
    return " ".join(visible.split())[:limit].rstrip()


def _article_path(source: Source, path: str) -> bool:
    if path in source.article_paths:
        return True
    if any(part in (".", "..") for part in unquote(path).split("/")):
        return False
    folded = path.casefold()
    return any(folded.startswith(prefix.casefold()) for prefix in source.article_path_prefixes)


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
            or not _article_path(source, parsed.path)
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
        summary = _text(tree, ATOM + "summary")
    else:
        title = _text(tree, "title")
        link = _text(tree, "link")
        date_value = _text(tree, "pubDate")
        summary = _text(tree, "description")
    title = _clean_title(title)
    urls = canonical_article_url(source, link)
    published_at = _timestamp(date_value, atom)
    if not title or urls is None or published_at is None:
        return None
    return Entry(
        title=title,
        url=urls[0],
        url_key=urls[1],
        published_at=published_at,
        summary=_clean_title(summary, MAX_SUMMARY_CHARS) or None,
    )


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


class _Anchors(HTMLParser):
    """Collect link targets, visible text and same-row cells; nothing is loaded or run.

    Each found anchor keeps a reference to its row's cell list, which is only
    complete once the row ends (the status cell usually follows the name cell).
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.found: list[tuple[str, str, list[str]]] = []
        self._href: str | None = None
        self._text: list[str] = []
        self._anchor_row: list[str] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None
        self._hidden: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self._hidden is None and tag in {"script", "style"}:
            self._hidden = tag
        elif tag == "tr":
            self.close_anchor()
            self._close_cell()
            self._row = []
        elif tag in {"td", "th"}:
            self._close_cell()
            self._cell = []
        elif tag == "a":
            self.close_anchor()
            self._href = dict(attrs).get("href")
            self._anchor_row = self._row if self._row is not None else []

    def handle_endtag(self, tag: str) -> None:
        if tag == self._hidden:
            self._hidden = None
        elif tag == "a":
            self.close_anchor()
        elif tag in {"td", "th"}:
            self._close_cell()
        elif tag == "tr":
            self.close_anchor()
            self._close_cell()
            self._row = None

    def handle_data(self, data: str) -> None:
        if self._hidden is not None:
            return
        if self._href is not None:
            self._text.append(data)
        if self._cell is not None:
            self._cell.append(data)

    def _close_cell(self) -> None:
        if self._cell is not None and self._row is not None:
            self._row.append(_clean_title("".join(self._cell)))
        self._cell = None

    def close_anchor(self) -> None:
        if self._href:
            self.found.append((self._href, "".join(self._text), self._anchor_row))
        self._href, self._text, self._anchor_row = None, [], []

    def finish(self) -> None:
        self.close_anchor()
        self._close_cell()
        self._row = None


# "The X Bill, 2026", "X (Amendment) Bill 2026": a name, not evidence of any stage.
BILL_NAME = re.compile(r"\b(?:Bill|Ordinance)\b[^0-9]{0,20}\b((?:19|20)[0-9]{2})\b")
# Words a bill list row uses for its status cell. The cell is kept verbatim as an
# unconfirmed candidate; it is never mapped to a stage or called verified.
_STATUS_WORDS = (
    "introduced", "passed", "pending", "assent", "withdrawn", "lapsed", "committee",
    "enacted", "referred", "consideration", "discussion", "negatived", "returned",
)  # fmt: skip
_HOUSES = ("lok sabha", "rajya sabha")


def _row_candidates(cells: list[str], title: str) -> tuple[str, str | None, str | None]:
    """Verbatim same-row words beside a bill link: context, house and status candidates."""
    beside = [cell for cell in cells if cell and cell != title]
    context = " | ".join(beside)[:MAX_TITLE_CHARS].rstrip(" |")
    house = next((cell for cell in beside if cell.casefold() in _HOUSES), None)
    if house is None:
        house = next(
            (
                cell
                for cell in beside
                if any(name in cell.casefold() for name in _HOUSES)
                and not any(word in cell.casefold() for word in _STATUS_WORDS)
            ),
            None,
        )
    status = next(
        (
            cell[:120].rstrip()
            for cell in reversed(beside)
            if any(word in cell.casefold() for word in _STATUS_WORDS)
        ),
        None,
    )
    return context, (house[:120].rstrip() if house else None), status


def parse_links(payload: bytes, source: Source) -> list[PageLink]:
    """Read bill names or notice names from a public list page, in page order."""
    if len(payload) > MAX_PAGE_BYTES:
        raise FeedError("page exceeds 2 MiB")
    parser = _Anchors()
    parser.feed(payload.decode("utf-8", errors="replace"))
    parser.close()
    parser.finish()
    links: dict[str, PageLink] = {}
    for href, text, cells in parser.found:
        try:
            urls = canonical_article_url(
                source, urljoin(str(source.feed_url), href.strip().replace(" ", "%20"))
            )
        except ValueError:
            continue
        if urls is None or urls[1] in links:
            continue
        parts = [part for part in urlsplit(urls[0]).path.split("/") if part]
        if source.role == "notices":
            # /whats-new/<examination>/<kind of notice>: the address itself carries the official wording.
            if len(parts) != 3:
                continue
            label = _clean_title(unquote(parts[2]))
            title = _clean_title(f"{unquote(parts[1])} - {label}")
        else:
            label, title = "", _clean_title(text)
            if len(parts) != 2 or not BILL_NAME.search(title):
                continue
        if title:
            context, house, status = (
                _row_candidates(cells, title) if source.role == "bills" else ("", None, None)
            )
            links[urls[1]] = PageLink(
                title=title, url=urls[0], url_key=urls[1], label=label,
                row_context=context, house_candidate=house, status_candidate=status,
            )  # fmt: skip
        if len(links) == MAX_ENTRIES:
            break
    return list(links.values())
