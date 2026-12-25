"""Complete bounded local month metadata, never article content or a synced publication."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, urlsplit

from pydantic import BaseModel, ConfigDict, Field

from jarvis.current_affairs import monthly
from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE
from jarvis.vault.writer import VaultError, VaultWriter, vault_identity

MAX_ROWS = 1000
MAX_LINKS = 2048
MAX_MARKDOWN_BYTES = 1024 * 1024
TTL_SECONDS = 300
MAX_CAPABILITIES = 32


class CompilationConflict(ValueError):
    pass


class CompilationOut(BaseModel):
    month: str
    timezone: Literal["Asia/Kolkata"] = "Asia/Kolkata"
    total: int
    urls_withheld: int
    markdown: str
    digest: str
    filename: str
    vault_available: bool
    save_token: str | None = None
    expires_at: str | None = None


class SaveCompilation(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    month: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    save_token: str = Field(pattern=r"^[a-f0-9]{32}\.[a-f0-9]{64}$")
    confirmed: Literal[True]


class SavedCompilation(BaseModel):
    filename: str
    digest: str
    cleanup_warning: str | None = None


@dataclass(frozen=True)
class Snapshot:
    month: str
    total: int
    urls_withheld: int
    markdown: str
    digest: str
    filename: str
    root: Path | None
    identity: tuple[int, int] | None


def _vault(conn: sqlite3.Connection) -> tuple[Path | None, tuple[int, int] | None]:
    row = conn.execute("select value_json from setting where key='vault_path'").fetchone()
    try:
        configured = json.loads(row[0]) if row else None
        if not isinstance(configured, str) or not configured:
            return None, None
        path = Path(configured)
        return path, vault_identity(path)
    except (ValueError, TypeError, VaultError, OSError):
        return None, None


# Per-source public query grammar: (allowed names, required names). Sources not
# listed here export path-only URLs; any query (tracking, tokens, …) is withheld.
_QUERY_GRAMMAR: dict[str, tuple[frozenset[str], frozenset[str]]] = {
    "pib-press-releases": (frozenset({"prid", "reg", "lang"}), frozenset({"prid"})),
    "rbi-press-releases": (frozenset({"prid"}), frozenset()),
}


def _public_article_url(source: Source, url: str) -> bool:
    """Whether this URL passes its own source's public export grammar.

    Imported URLs can carry arbitrary (including reversibly encoded) private data.
    This export is stricter than the general feed import: withhold every percent
    escape, fragment, duplicate, unknown parameter and non-decimal query value,
    rather than guessing which layer to decode. Host/path must already match the
    source registry (canonical_article_url). New source/path/query formats require
    an explicit policy update here; until then only that URL is withheld.
    """
    canonical = canonical_article_url(source, url)
    if canonical is None or canonical[0] != url:
        return False
    if (
        "%" in url
        or re.search(r"[\x00-\x20\x7f\\]", url)
        or any(unicodedata.category(ch).startswith("C") for ch in url)
    ):
        return False
    parsed = urlsplit(url)
    if not re.fullmatch(r"/[A-Za-z0-9._~/-]*", parsed.path) or "//" in parsed.path or "/." in parsed.path:
        return False
    allowed, required = _QUERY_GRAMMAR.get(source.id, (frozenset(), frozenset()))
    if not parsed.query:
        return not required
    if not allowed:
        return False
    # Raw grammar means parse_qsl cannot decode an alternate representation,
    # including nested percent encodings or encoded Unicode/control characters.
    if not re.fullmatch(r"[A-Za-z]+=[0-9]{1,20}(?:&[A-Za-z]+=[0-9]{1,20})*", parsed.query):
        return False
    # More fields than the grammar allows can never pass (unknown/duplicate
    # names); withhold this URL instead of letting parse_qsl's max_num_fields
    # raise and reject the whole month.
    if parsed.query.count("&") + 1 > len(allowed):
        return False
    try:
        pairs = parse_qsl(parsed.query, strict_parsing=True, max_num_fields=len(allowed))
    except ValueError:
        return False
    names = [name.lower() for name, _ in pairs]
    return (
        len(names) == len(set(names))
        and required <= set(names) <= allowed
        and all(re.fullmatch(r"[0-9]{1,20}", value) for _, value in pairs)
    )


def _wikilink(title: str) -> str | None:
    """An Obsidian wikilink target from an untrusted syllabus title, or None.

    Brackets, pipe, heading/block markers and controls are removed so a title
    cannot become an embed, alias, or heading link; the caller falls back to
    escaped literal text when nothing linkable remains.
    """
    plain = "".join(
        ch
        for ch in title
        if ch not in "[]|#^\\" and (ch.isspace() or not unicodedata.category(ch).startswith("C"))
    )
    plain = " ".join(plain.split()).strip(".-")
    return f"[[{plain}]]" if plain else None


def _markdown(month: str, items: list[tuple[monthly.MonthlyEntry, bool]], urls_withheld: int) -> str:
    total = len(items)
    lines = [
        "---",
        "type: monthly-current-affairs",
        f"month: {month}",
        "timezone: Asia/Kolkata",
        f"total: {total}",
        f"urls_withheld: {urls_withheld}",
        "tags: [current-affairs, monthly-compilation]",
        "---",
        f"# Monthly headline compilation — {month} (IST)",
        "",
        f"Complete saved-month metadata roster: {total} entries.",
        "All currently saved entries are included (none)."
        if total == 0
        else "All currently saved entries for this month are included.",
        "Live local snapshot at load time, not a complete news record.",
        "Owner-supplied metadata only. Categories and syllabus links are owner choices, "
        "not verified article facts or legal status.",
        "Private notes, revisit dates and local passage excerpts are excluded.",
    ]
    if urls_withheld:
        lines.append(
            f"{urls_withheld} source URL(s) withheld: they did not pass their source's "
            "public URL check, so the headlines are included without those links."
        )
    for label in monthly._ORDER:
        group = [(item, safe) for item, safe in items if item.category == label]
        if not group:
            continue
        lines.extend(["", f"## Owner category: {label}" if label is not None else "## Unclassified"])
        for item, safe in group:
            lines.extend(
                [
                    f"- {monthly._literal(item.title)}",
                    f"  - {monthly._literal(item.source_name)} · {item.publication_date_ist.isoformat()} IST",
                    f"  - Origin: {'Live feed' if item.provenance == 'publisher_feed' else 'Local snapshot'}",
                    f"  - Source URL: {monthly._code(item.url)}"
                    if safe
                    else "  - Source URL withheld: it did not pass this source's public URL check.",
                ]
            )
            if item.syllabus_links:
                titles = "; ".join(
                    _wikilink(link.title) or monthly._literal(link.title) for link in item.syllabus_links
                )
                lines.append(f"  - Owner-confirmed syllabus: {titles}")
    return "\n".join(lines) + "\n"


def snapshot(
    conn: sqlite3.Connection, sources: dict[str, Source], month: str, stored_secrets: Callable[[], list[str]]
) -> Snapshot:
    first, end = monthly._bounds(month)
    placeholders = ",".join("?" for _ in sources)
    where = f"e.source_id in ({placeholders}) and e.published_at >= ? and e.published_at < ?"
    args = (*sources, first, end)
    count, largest_title, largest_url = conn.execute(
        f"select count(*),max(length(e.title)),max(length(e.url)) from current_affairs_entry e where {where}",
        args,
    ).fetchone()
    if count > MAX_ROWS or (largest_title or 0) > 300 or (largest_url or 0) > 2048:
        raise CompilationConflict("Month exceeds the bounded complete compilation limit. Use paged review.")
    links, largest = conn.execute(
        "select count(*),max(length(n.title)) from current_affairs_entry e "
        "join link l on l.src_id=e.source_id||':'||e.url_key "
        "and l.src_type=? and l.kind=? and l.dst_type='node' "
        f"join syllabus_node n on n.id=l.dst_id where {where}",
        (SOURCE_TYPE, LINK_KIND, *args),
    ).fetchone()
    if links > MAX_LINKS or (largest or 0) > 1000:
        raise CompilationConflict("Month contains too many or oversized saved labels. Use paged review.")
    review = monthly.review(conn, sources, month, 1, MAX_ROWS)
    if review.total != count or len(review.items) != count or review.has_more:
        raise CompilationConflict("Month changed or cannot be compiled completely.")
    # The writer's existing guard checks raw metadata before Markdown escaping can
    # obscure secret-shaped strings, even when no vault was selected.
    guard = VaultWriter(Path("."), stored_secrets)
    # One unsafe URL withholds only that URL, never the whole month: the headline
    # stays, the raw URL is neither rendered nor secret-checked (it is not exported).
    items: list[tuple[monthly.MonthlyEntry, bool]] = []
    for item in review.items:
        # A source missing from the registry at compilation time withholds
        # only that URL; it must not KeyError the whole month.
        source = sources.get(item.source_id)
        safe = source is not None and _public_article_url(source, item.url)
        guard._check_text(
            "\n".join(
                [
                    item.title,
                    item.source_name,
                    *([item.url] if safe else []),
                    *[link.title for link in item.syllabus_links],
                ]
            )
        )
        items.append((item, safe))
    urls_withheld = sum(1 for _item, safe in items if not safe)
    text = _markdown(month, items, urls_withheld)
    encoded = text.encode("utf-8")
    if len(encoded) > MAX_MARKDOWN_BYTES:
        raise CompilationConflict("Complete compilation exceeds the byte limit. Use paged review.")
    guard._check_text(text)
    digest = hashlib.sha256(encoded).hexdigest()
    root, identity = _vault(conn)
    return Snapshot(
        month,
        count,
        urls_withheld,
        text,
        digest,
        f"JARVIS Monthly CA {month} {digest[:16]}.md",
        root,
        identity,
    )


class Compiler:
    """Per-process bounded, expiring owner preview capabilities; no DB state."""

    def __init__(self) -> None:
        self._key = secrets.token_bytes(32)
        self._issued: dict[str, float] = {}

    def _purge(self) -> None:
        now = time.monotonic()
        self._issued = {token: expires for token, expires in self._issued.items() if expires > now}

    def _signature(self, nonce: str, current: Snapshot) -> str:
        payload = json.dumps(
            [nonce, current.month, current.digest, current.filename, str(current.root), current.identity]
        )
        return hmac.new(self._key, payload.encode(), hashlib.sha256).hexdigest()

    def preview(self, current: Snapshot) -> CompilationOut:
        token = expires_at = None
        if current.root is not None and current.identity is not None:
            self._purge()
            if len(self._issued) >= MAX_CAPABILITIES:
                del self._issued[next(iter(self._issued))]
            nonce = secrets.token_hex(16)
            token = nonce + "." + self._signature(nonce, current)
            self._issued[token] = time.monotonic() + TTL_SECONDS
            expires_at = (datetime.now(UTC) + timedelta(seconds=TTL_SECONDS)).isoformat()
        return CompilationOut(
            month=current.month,
            total=current.total,
            urls_withheld=current.urls_withheld,
            markdown=current.markdown,
            digest=current.digest,
            filename=current.filename,
            vault_available=token is not None,
            save_token=token,
            expires_at=expires_at,
        )

    def save(
        self, current: Snapshot, body: SaveCompilation, stored_secrets: Callable[[], list[str]]
    ) -> SavedCompilation:
        self._purge()
        nonce = body.save_token.split(".")[0]
        if (
            current.root is None
            or current.identity is None
            or body.month != current.month
            or body.digest != current.digest
            or body.save_token not in self._issued
            or not hmac.compare_digest(body.save_token, nonce + "." + self._signature(nonce, current))
        ):
            raise CompilationConflict("Month, content, vault, or preview capability changed. Preview again.")
        # Consume before attempting publication: any failure requires a fresh owner review.
        del self._issued[body.save_token]
        warning = VaultWriter(current.root, stored_secrets).create_snapshot(
            current.filename, current.markdown, current.identity
        )
        return SavedCompilation(filename=current.filename, digest=current.digest, cleanup_warning=warning)
