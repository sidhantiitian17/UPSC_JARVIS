"""Owner-confirmed study links; suggested words are not article evidence."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from secrets import token_hex
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.coverage.service import distinct_scope_coverage
from jarvis.current_affairs.feeds import MAX_URL_CHARS, Source, canonical_article_url
from jarvis.current_affairs.mixed_epoch import rotate as rotate_mixed_epoch
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.library.service import search
from jarvis.syllabus.active_ontology import authority_write

SOURCE_TYPE = "current_affairs"
LINK_KIND = "owner-related"
_MAX_LINKS = 10
_MAX_RESULTS_PER_KIND = 4
_MAX_TERMS = 16
_EXCERPT_CHARS = 480
_TOKEN = re.compile(r"[^\W_]+")
_CHUNK_ID = re.compile(r"[1-9][0-9]{0,18}")
_STOP = frozenset(
    "about after also announced before during first from government into news official "
    "press release said says today updates will with would years year".split()
)
TargetKind = Literal["node", "chunk"]


class RelatedError(ValueError):
    """An explicit link could not be saved safely."""


class HeadlineRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str = Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")
    url: str = Field(min_length=1, max_length=MAX_URL_CHARS)


class RelatedQuery(HeadlineRef):
    search: str = Field(default="", max_length=120)


class LinkEdit(HeadlineRef):
    kind: TargetKind
    target_id: str = Field(min_length=1, max_length=160)
    confirm: bool = Field(strict=True)


class StaticEvidence(BaseModel):
    verified_pages: float
    target_pages: int | None
    percent: int | None
    verified_sessions: int
    direct_recorded_sessions: int


class RelatedTarget(BaseModel):
    kind: TargetKind
    target_id: str
    title: str
    matched_terms: list[str]
    document_id: int | None = None
    page: int | None = None
    excerpt: str | None = None
    static_evidence: StaticEvidence | None = None


class RelatedOut(BaseModel):
    provenance: Provenance
    match_basis: Literal["headline", "owner_search"]
    saved: list[RelatedTarget]
    suggestions: list[RelatedTarget]


@dataclass(frozen=True)
class _Headline:
    key: str
    title: str
    provenance: Provenance


def resolve_headline(conn: sqlite3.Connection, sources: dict[str, Source], ref: HeadlineRef) -> _Headline:
    source = sources.get(ref.source_id)
    candidate = canonical_article_url(source, ref.url) if source is not None else None
    if candidate is None:
        raise KeyError("headline")
    _, url_key = candidate
    row = conn.execute(
        f"select title,{PROVENANCE_SQL} from current_affairs_entry e where source_id=? and url_key=?",
        (ref.source_id, url_key),
    ).fetchone()
    if row is None:
        raise KeyError("headline")
    return _Headline(f"{ref.source_id}:{url_key}", row["title"], row["provenance"])


def _tokens(text: str) -> list[str]:
    return list(
        dict.fromkeys(
            word
            for word in _TOKEN.findall(text.casefold())
            if 3 <= len(word) <= 40 and word not in _STOP and not word.isdecimal()
        )
    )


def _matched(text: str, terms: list[str]) -> list[str]:
    relevant = set(_tokens(text))
    return [word for word in terms if word in relevant]


def _node(row: sqlite3.Row, terms: list[str]) -> RelatedTarget:
    return RelatedTarget(
        kind="node", target_id=row["id"], title=row["title"], matched_terms=_matched(row["title"], terms)
    )


def _chunk(row: sqlite3.Row, terms: list[str]) -> RelatedTarget:
    excerpt = row["text"][:_EXCERPT_CHARS]
    return RelatedTarget(
        kind="chunk",
        target_id=str(row["id"]),
        title=row["title"],
        matched_terms=_matched(excerpt, terms),
        document_id=row["document_id"],
        page=row["page"],
        excerpt=excerpt,
    )


def _chunk_id(value: str) -> int:
    if not _CHUNK_ID.fullmatch(value) or int(value) > 2**63 - 1:
        raise RelatedError("Passage ID is invalid.")
    return int(value)


def _load_target(
    conn: sqlite3.Connection, kind: TargetKind, target_id: str, terms: list[str]
) -> RelatedTarget | None:
    if kind == "node":
        node = conn.execute("select id,title from syllabus_node where id=?", (target_id,)).fetchone()
        return _node(node, terms) if node is not None else None
    page = conn.execute(
        "select c.id,c.document_id,c.page,c.text,d.title from chunk c "
        "join document d on d.id=c.document_id where c.id=?",
        (_chunk_id(target_id),),
    ).fetchone()
    return _chunk(page, terms) if page is not None else None


def _saved(conn: sqlite3.Connection, headline: _Headline, terms: list[str]) -> list[RelatedTarget]:
    pairs = conn.execute(
        "select dst_type,dst_id from link where src_type=? and src_id=? and kind=? order by dst_type,dst_id",
        (SOURCE_TYPE, headline.key, LINK_KIND),
    )
    saved = [_load_target(conn, row["dst_type"], row["dst_id"], terms) for row in pairs]
    return [target for target in saved if target is not None]


def _suggestions(
    conn: sqlite3.Connection, terms: list[str], excluded: set[tuple[str, str]], manual_search: bool
) -> list[RelatedTarget]:
    minimum = 1 if manual_search else 2
    if len(terms) < minimum:
        return []
    nodes = [
        _node(row, terms)
        for row in conn.execute(
            "select id,title from syllabus_node where kind != 'paper' order by id limit 4000"
        )
        if ("node", row["id"]) not in excluded
    ]
    # Only pass bounded, extracted words into the existing local Library FTS search.
    chunks = [
        hit for hit in search(conn, " ".join(terms), limit=50) if ("chunk", str(hit["id"])) not in excluded
    ]
    passages = [
        target for hit in chunks if (target := _load_target(conn, "chunk", str(hit["id"]), terms)) is not None
    ]

    def ranked(items: list[RelatedTarget]) -> list[RelatedTarget]:
        matches = (item for item in items if len(item.matched_terms) >= minimum)
        return sorted(matches, key=lambda item: (-len(item.matched_terms), item.target_id))[
            :_MAX_RESULTS_PER_KIND
        ]

    return [*ranked(nodes), *ranked(passages)]


def _related(conn: sqlite3.Connection, headline: _Headline, search_query: str = "") -> RelatedOut:
    manual = bool(search_query.strip())
    headline_terms = _tokens(headline.title)[:_MAX_TERMS]
    terms = _tokens(search_query)[:_MAX_TERMS] if manual else headline_terms
    saved = _saved(conn, headline, headline_terms)
    for target in saved:
        if target.kind == "chunk":
            # Saved excerpts require explicit exact-file proof; suggestions remain indexed previews.
            target.excerpt = None
            target.matched_terms = []
    if any(target.kind == "node" for target in saved):
        for target in saved:
            node = distinct_scope_coverage(conn, target.target_id) if target.kind == "node" else None
            if node is not None:
                recorded = conn.execute(
                    "select count(distinct s.id) from study_session s join link l "
                    "on l.src_id=cast(s.id as text) where l.src_type='session' "
                    "and l.dst_type='node' and l.kind='tag' and l.dst_id=? "
                    "and s.status in ('done','skipped') and s.focused_seconds>0",
                    (target.target_id,),
                ).fetchone()[0]
                target.static_evidence = StaticEvidence(
                    verified_pages=node["verified_pages"],
                    target_pages=node["target_pages"],
                    percent=node["percent"],
                    verified_sessions=node["sessions"],
                    direct_recorded_sessions=recorded,
                )
    return RelatedOut(
        provenance=headline.provenance,
        match_basis="owner_search" if manual else "headline",
        saved=saved,
        suggestions=_suggestions(conn, terms, {(item.kind, item.target_id) for item in saved}, manual),
    )


def related(conn: sqlite3.Connection, sources: dict[str, Source], body: RelatedQuery) -> RelatedOut:
    return _related(conn, resolve_headline(conn, sources, body), body.search)


def update(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    body: LinkEdit,
    *,
    remove: bool,
    on_chunk_removed: Callable[[sqlite3.Connection, str, str], None] | None = None,
) -> RelatedOut:
    with authority_write(conn):
        headline = resolve_headline(conn, sources, body)
        if body.kind == "chunk":
            _chunk_id(body.target_id)
        values = (SOURCE_TYPE, headline.key, body.kind, body.target_id, LINK_KIND)
        if remove:
            changed = conn.execute(
                "delete from link where src_type=? and src_id=? and dst_type=? and dst_id=? and kind=?",
                values,
            )
            if body.kind == "chunk" and on_chunk_removed is not None:
                on_chunk_removed(conn, headline.key, body.target_id)
        else:
            target = _load_target(conn, body.kind, body.target_id, [])
            if target is None:
                raise KeyError("target")
            saved = _saved(conn, headline, [])
            already_linked = any((item.kind, item.target_id) == (body.kind, body.target_id) for item in saved)
            if not already_linked and len(saved) >= _MAX_LINKS:
                raise RelatedError(f"Save at most {_MAX_LINKS} local study links per headline.")
            changed = conn.execute(
                "insert into link(src_type,src_id,dst_type,dst_id,kind) values (?,?,?,?,?) "
                "on conflict do nothing",
                values,
            )
        if body.kind == "node" and changed.rowcount == 1:
            # Whole-link roster changes retire the reading mark even when a
            # later inverse operation would restore the same membership list.
            from jarvis.current_affairs import reading

            try:
                reading.invalidate_headline_review(conn, headline.key)
            except reading.ReadingInputError as exc:
                raise RelatedError("Local reading window metadata is unreadable.") from exc
        if body.kind == "chunk" and changed.rowcount == 1:
            rotate_mixed_epoch(conn)
            # Rotate the revision on an actual related-passage mutation, not an
            # idempotent link request. Keep the still-valid node edition approval.
            # This prevents a reviewed CA/static prompt from reviving after unlink/relink.
            source_id, url_key = headline.key.split(":", 1)
            conn.execute(
                "update ca_edition_binding set approval_revision=?,proposal_token=NULL,"
                "proposal_digest=NULL,proposal_expires_at=NULL where source_id=? and url_key=?",
                (token_hex(32), source_id, url_key),
            )
    return _related(conn, headline)
