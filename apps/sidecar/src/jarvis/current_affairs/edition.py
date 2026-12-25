"""Explicit current-loaded-ontology edition reconfirmation for one saved headline link."""

from __future__ import annotations

import hmac
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from secrets import token_hex
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from jarvis.current_affairs.feeds import MAX_TITLE_CHARS, Source, canonical_article_url
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE, HeadlineRef
from jarvis.syllabus.active_ontology import (
    ActiveNode,
    CheckedRoster,
    active_microtheme,
    checked_roster,
    digest,
    valid_digest,
)

TTL = timedelta(minutes=5)
Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


class EditionConflict(ValueError):
    """Current source, owner link, roster, or preview no longer agrees."""


class OntologyIntegrityConflict(EditionConflict):
    """Whole loaded roster invalid; retire the generation after rollback."""


class EditionRef(HeadlineRef):
    node_id: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")


class EditionConfirmIn(EditionRef):
    proposal_token: Digest
    preview_digest: Digest
    confirm: bool = Field(strict=True)


class EditionRevokeIn(EditionRef):
    expected_approval_revision: Digest
    confirm: bool = Field(strict=True)


class EditionHeadline(BaseModel):
    source_id: str
    source_name: str
    url: str
    title: str
    published_at: str
    provenance: Provenance


class EditionPathNode(BaseModel):
    node_id: str
    title: str
    kind: str


class EditionPreviewOut(BaseModel):
    proposal_token: Digest
    preview_digest: Digest
    expires_at: str
    headline: EditionHeadline
    node_path: list[EditionPathNode]
    ontology_generation: Digest
    roster_sha256: Digest
    lineage_sha256: Digest
    approval_revision: Digest


class EditionStatus(BaseModel):
    status: Literal["owner_reconfirmed_current_loaded_edition", "pending_reconfirmation"]
    edition_verified: bool
    reason: Literal[
        "confirmed",
        "ontology_unavailable",
        "node_not_current",
        "source_or_link_changed",
        "approval_missing_or_stale",
    ]
    approval_revision: Digest | None = None
    confirmed_at: str | None = None


@dataclass(frozen=True)
class LinkEvidence:
    key: tuple[str, str, str]
    headline: EditionHeadline
    headline_sha256: str


def _now() -> datetime:
    return datetime.now(UTC)


def _link(conn: sqlite3.Connection, sources: dict[str, Source], ref: EditionRef) -> LinkEvidence:
    source = sources.get(ref.source_id)
    normalized = canonical_article_url(source, ref.url) if source is not None else None
    if normalized is None or source is None:
        raise EditionConflict("Stored headline identity is no longer authorized.")
    _, url_key = normalized
    row = conn.execute(
        f"select url,title,published_at,{PROVENANCE_SQL} from current_affairs_entry e "
        "where source_id=? and url_key=?",
        (source.id, url_key),
    ).fetchone()
    try:
        if row is None or not all(isinstance(value, str) for value in row):
            raise ValueError()
        stamp = datetime.fromisoformat(row["published_at"])
        if (
            canonical_article_url(source, row["url"]) != (row["url"], url_key)
            or stamp.utcoffset() is None
            or stamp.astimezone(UTC).isoformat(timespec="seconds") != row["published_at"]
            or not 0 < len(row["title"]) <= MAX_TITLE_CHARS
            or not row["title"].strip()
        ):
            raise ValueError()
    except (ValueError, TypeError, AttributeError, OverflowError) as exc:
        raise EditionConflict("Stored headline metadata no longer matches its authorized identity.") from exc
    if (
        conn.execute(
            "select 1 from link where src_type=? and src_id=? and dst_type='node' and dst_id=? and kind=?",
            (SOURCE_TYPE, f"{source.id}:{url_key}", ref.node_id, LINK_KIND),
        ).fetchone()
        is None
    ):
        raise EditionConflict("The owner link is no longer present.")
    headline = EditionHeadline(source_id=source.id, source_name=source.name, **dict(row))
    fingerprint = digest(["ca-headline-v1", url_key, headline.model_dump(), source.model_dump(mode="json")])
    return LinkEvidence((source.id, url_key, ref.node_id), headline, fingerprint)


def _node(conn: sqlite3.Connection, node_id: str, available: bool) -> ActiveNode:
    try:
        roster = checked_roster(conn, available=available)
    except sqlite3.Error as exc:
        raise OntologyIntegrityConflict(
            "Loaded ontology integrity unavailable. Reload before retrying."
        ) from exc
    if available and roster is None:
        raise OntologyIntegrityConflict("Loaded ontology integrity failed. Reload before retrying.")
    active = active_microtheme(conn, node_id, roster=roster)
    if active is None:
        raise EditionConflict("This microtheme is not verified in the currently loaded ontology roster.")
    return active


def _binding(conn: sqlite3.Connection, key: tuple[str, str, str]) -> sqlite3.Row | None:
    return conn.execute(
        "select * from ca_edition_binding where source_id=? and url_key=? and node_id=?", key
    ).fetchone()


def _valid_binding(row: sqlite3.Row | None) -> bool:
    return row is not None and all(valid_digest(row[key]) for key in ("link_generation", "approval_revision"))


def _preview_digest(link: LinkEvidence, node: ActiveNode, row: sqlite3.Row, token: str, expires: str) -> str:
    return digest(
        [
            "ca-edition-preview-v1",
            link.key,
            link.headline_sha256,
            node.generation,
            node.roster_sha256,
            node.lineage_sha256,
            row["link_generation"],
            row["approval_revision"],
            token,
            expires,
        ]
    )


def preview(
    conn: sqlite3.Connection, sources: dict[str, Source], ref: EditionRef, *, available: bool
) -> EditionPreviewOut:
    if not conn.in_transaction:
        raise RuntimeError("Edition preview requires an authority transaction.")
    link = _link(conn, sources, ref)
    node = _node(conn, ref.node_id, available)
    # Legacy existing link IDs have no epoch. Seed a non-authorizing generation
    # only during an explicit preview, not when restoring or reading old data.
    conn.execute(
        "insert into ca_edition_binding(source_id,url_key,node_id,link_generation,approval_revision) "
        "values(?,?,?,?,?) on conflict(source_id,url_key,node_id) do nothing",
        (*link.key, token_hex(32), token_hex(32)),
    )
    row = _binding(conn, link.key)
    if not _valid_binding(row):
        raise EditionConflict("Stored link generation is malformed. Remove and re-add the owner link.")
    assert row is not None
    token, expires = token_hex(32), (_now() + TTL).isoformat()
    checksum = _preview_digest(link, node, row, token, expires)
    conn.execute(
        "update ca_edition_binding set proposal_token=?,proposal_digest=?,proposal_expires_at=? "
        "where source_id=? and url_key=? and node_id=?",
        (token, checksum, expires, *link.key),
    )
    return EditionPreviewOut(
        proposal_token=token,
        preview_digest=checksum,
        expires_at=expires,
        headline=link.headline,
        node_path=[EditionPathNode(**item) for item in node.path],
        ontology_generation=node.generation,
        roster_sha256=node.roster_sha256,
        lineage_sha256=node.lineage_sha256,
        approval_revision=row["approval_revision"],
    )


def _date(raw: str | None) -> datetime | None:
    try:
        value = datetime.fromisoformat(raw)
        return value.astimezone(UTC) if value.utcoffset() is not None else None
    except (ValueError, TypeError, OverflowError):
        return None


def status(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    ref: EditionRef,
    *,
    roster: CheckedRoster | None,
    read_snapshot: bool,
) -> EditionStatus:
    # This is a read model. Never interpret uncommitted approval rows after
    # a rollback failure as current owner evidence.
    if conn.in_transaction and not read_snapshot:
        return EditionStatus(
            status="pending_reconfirmation", edition_verified=False, reason="ontology_unavailable"
        )
    try:
        link = _link(conn, sources, ref)
    except EditionConflict:
        return EditionStatus(
            status="pending_reconfirmation", edition_verified=False, reason="source_or_link_changed"
        )
    row = _binding(conn, link.key)
    revision = row["approval_revision"] if _valid_binding(row) and row is not None else None
    node = active_microtheme(conn, ref.node_id, roster=roster)
    if node is None:
        return EditionStatus(
            status="pending_reconfirmation",
            edition_verified=False,
            approval_revision=revision,
            reason="node_not_current" if roster is not None else "ontology_unavailable",
        )
    approved = _date(row["approved_at"]) if row else None
    if (
        row is not None
        and _valid_binding(row)
        and approved is not None
        and approved <= _now()
        and row["approved_link_generation"] == row["link_generation"]
        and row["approved_headline_sha256"] == link.headline_sha256
        and row["approved_ontology_generation"] == node.generation
        and row["approved_lineage_sha256"] == node.lineage_sha256
    ):
        return EditionStatus(
            status="owner_reconfirmed_current_loaded_edition",
            edition_verified=True,
            reason="confirmed",
            approval_revision=revision,
            confirmed_at=row["approved_at"],
        )
    return EditionStatus(
        status="pending_reconfirmation",
        edition_verified=False,
        reason="approval_missing_or_stale",
        approval_revision=revision,
    )


def confirm(
    conn: sqlite3.Connection, sources: dict[str, Source], body: EditionConfirmIn, *, available: bool
) -> EditionStatus:
    if not body.confirm:
        raise ValueError("Explicit owner confirmation required.")
    if not conn.in_transaction:
        raise RuntimeError("Edition confirmation requires an authority transaction.")
    link = _link(conn, sources, body)
    node = _node(conn, body.node_id, available)
    row = _binding(conn, link.key)
    now = _now()
    expiry = _date(row["proposal_expires_at"]) if row else None
    if (
        row is None
        or not _valid_binding(row)
        or expiry is None
        or not timedelta(0) < expiry - now <= TTL
        or not isinstance(row["proposal_token"], str)
        or not isinstance(row["proposal_digest"], str)
        or not hmac.compare_digest(row["proposal_token"], body.proposal_token)
        or not hmac.compare_digest(row["proposal_digest"], body.preview_digest)
        or not hmac.compare_digest(
            _preview_digest(link, node, row, body.proposal_token, row["proposal_expires_at"]),
            body.preview_digest,
        )
    ):
        raise EditionConflict("Preview expired or changed. Review the exact current edition again.")
    revision = token_hex(32)
    result = conn.execute(
        "update ca_edition_binding set approval_revision=?,approved_link_generation=?,"
        "approved_headline_sha256=?,"
        "approved_ontology_generation=?,approved_lineage_sha256=?,approved_at=?,"
        "proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL "
        "where source_id=? and url_key=? and node_id=? and link_generation=? and approval_revision=? "
        "and proposal_token=? and proposal_digest=?",
        (
            revision,
            row["link_generation"],
            link.headline_sha256,
            node.generation,
            node.lineage_sha256,
            now.isoformat(),
            *link.key,
            row["link_generation"],
            row["approval_revision"],
            body.proposal_token,
            body.preview_digest,
        ),
    )
    if result.rowcount != 1:
        raise EditionConflict("Preview changed; reload before confirming.")
    return EditionStatus(
        status="owner_reconfirmed_current_loaded_edition",
        edition_verified=True,
        reason="confirmed",
        approval_revision=revision,
        confirmed_at=now.isoformat(),
    )


def revoke(conn: sqlite3.Connection, sources: dict[str, Source], body: EditionRevokeIn) -> EditionStatus:
    if not body.confirm:
        raise ValueError("Explicit owner confirmation required.")
    if not conn.in_transaction:
        raise RuntimeError("Edition revocation requires an authority transaction.")
    link = _link(conn, sources, body)
    revision = token_hex(32)
    result = conn.execute(
        "update ca_edition_binding set approval_revision=?,approved_link_generation=NULL,"
        "approved_headline_sha256=NULL,"
        "approved_ontology_generation=NULL,approved_lineage_sha256=NULL,approved_at=NULL,"
        "proposal_token=NULL,proposal_digest=NULL,proposal_expires_at=NULL "
        "where source_id=? and url_key=? and node_id=? and approval_revision=?",
        (revision, *link.key, body.expected_approval_revision),
    )
    if result.rowcount != 1:
        raise EditionConflict("Edition binding changed; reload before revoking.")
    return EditionStatus(
        status="pending_reconfirmation",
        edition_verified=False,
        reason="approval_missing_or_stale",
        approval_revision=revision,
    )
