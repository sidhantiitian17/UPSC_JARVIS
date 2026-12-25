"""Explicit local derived vector cache. Full-generation barriers; bounded streaming cosine."""

from __future__ import annotations

import heapq
import json
import math
import sqlite3
import stat
import struct
import uuid
from hashlib import sha256

from pydantic import BaseModel

from jarvis.ask.semantic import COSINE_FLOOR, MAX_CHUNK_TEXT, MAX_RESULTS, SCOPE_SQL, EmbeddingModel, Scope
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.library.service import LibraryError, indexed_pdf
from jarvis.library.source_proof import local_source_path

MAX_INDEX_CHUNKS = 25_000
MAX_BATCH = 256
ENCODER_REVISION = 1
PROOF_BYTES = 32 * 1024 * 1024
_PROCESS_NONCE = uuid.uuid4().hex
_NATIVE = "d.kind='pdf' and d.scanned=0"
_FROM = "from chunk c join document d on d.id=c.document_id"


class IndexConflict(ValueError):
    """No write was authorized by the stale index receipt."""


class IndexStatus(BaseModel):
    revision: str
    model_fingerprint: str | None
    total_chunks: int
    processed_chunks: int
    vector_chunks: int
    ready: bool
    has_cache: bool
    over_budget: bool
    computed_this_batch: int = 0


def _hash(value: object) -> str:
    return sha256(json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


def _meta(conn: sqlite3.Connection) -> dict | None:
    row = conn.execute("select * from related_index_state where singleton=1").fetchone()
    return dict(row) if row is not None else None


def status(conn: sqlite3.Connection, model: EmbeddingModel | None) -> IndexStatus:
    meta = _meta(conn)
    total = conn.execute(f"select count(*) {_FROM} where {_NATIVE}").fetchone()[0]
    current_model = model.digest if model else None
    matches = bool(
        meta
        and current_model
        and meta["model_sha"] == current_model
        and meta["encoder_revision"] == ENCODER_REVISION
    )
    processed, vectors = (0, 0)
    if matches:
        processed, vectors = conn.execute(
            f"select count(*),count(e.vector) {_FROM} join related_index_entry e on e.chunk_id=c.id "
            f"where {_NATIVE} and e.edition_sha=d.sha256"
        ).fetchone()
    ready = bool(
        matches
        and meta
        and total <= MAX_INDEX_CHUNKS
        and total == processed
        and meta["complete_generation"] == meta["generation"]
    )
    return IndexStatus(
        revision=_hash([_PROCESS_NONCE, meta, current_model, total, processed, vectors]),
        model_fingerprint=current_model[:12] if current_model else None,
        total_chunks=total,
        processed_chunks=processed,
        vector_chunks=vectors,
        ready=ready,
        has_cache=bool(meta and meta["model_sha"]),
        over_budget=total > MAX_INDEX_CHUNKS,
    )


def clear(conn: sqlite3.Connection) -> None:
    """Caller owns transaction/lock. Rotate revision even when the cache was empty."""
    conn.execute("delete from related_index_entry")
    conn.execute(
        "insert into related_index_state(singleton,epoch,generation) values(1,lower(hex(randomblob(16))),0) "
        "on conflict(singleton) do update set epoch=excluded.epoch,generation=generation+1,"
        "model_sha=NULL,encoder_revision=NULL,complete_generation=NULL"
    )


def _source_digest(row: dict) -> str:
    return _hash(
        [
            row[key]
            for key in ("id", "document_id", "sha256", "page", "ordinal", "char_start", "char_end", "text")
        ]
    )


def _vector_digest(model: EmbeddingModel, source: str, blob: bytes) -> str:
    return sha256(model.digest.encode() + source.encode() + blob).hexdigest()


def prepare(conn: sqlite3.Connection, model: EmbeddingModel, expected_revision: str) -> IndexStatus:
    """One bounded batch inside a BEGIN IMMEDIATE transaction, never a background write."""
    previous = status(conn, model)
    if previous.revision != expected_revision:
        raise IndexConflict("The index changed. Refresh its status before preparing another batch.")
    if previous.over_budget:
        return previous
    meta = _meta(conn)
    if not meta or meta["model_sha"] != model.digest or meta["encoder_revision"] != ENCODER_REVISION:
        clear(conn)
        conn.execute(
            "update related_index_state set model_sha=?,encoder_revision=? where singleton=1",
            (model.digest, ENCODER_REVISION),
        )
    # Include non-embeddable native paragraphs as explicit null receipts. Do not load oversized text.
    rows = conn.execute(
        "select c.id,c.document_id,c.page,c.ordinal,c.char_start,c.char_end,d.sha256,"
        "case when length(c.text) between 1 and ? then c.text end text "
        f"{_FROM} left join related_index_entry e on e.chunk_id=c.id "
        f"where {_NATIVE} and (e.chunk_id is null or e.edition_sha<>d.sha256) order by c.id limit ?",
        (MAX_CHUNK_TEXT, min(MAX_BATCH, model.batch_size)),
    ).fetchall()
    texts = [row["text"] for row in rows if row["text"] is not None]
    encoded = iter(model.embed_many(texts) if texts else [])
    for item in rows:
        row = dict(item)
        source = _source_digest(row) if row["text"] is not None else None
        vector = next(encoded) if source is not None else None
        blob = struct.pack(f"<{model.dimensions}f", *vector) if vector is not None else None
        digest = _vector_digest(model, source, blob) if source is not None and blob is not None else None
        conn.execute(
            "insert or replace into related_index_entry"
            "(chunk_id,edition_sha,source_digest,vector,vector_digest) "
            "values(?,?,?,?,?)",
            (row["id"], row["sha256"], source, blob, digest),
        )
    after = status(conn, model)
    if after.total_chunks == after.processed_chunks:
        conn.execute("update related_index_state set complete_generation=generation where singleton=1")
    return status(conn, model).model_copy(update={"computed_this_batch": len(rows)})


def rank(
    conn: sqlite3.Connection,
    question: str,
    model: EmbeddingModel,
    excluded: set[int],
    *,
    scope: Scope | None = None,
) -> tuple[list[dict], str]:
    before = status(conn, model)
    if not before.ready:
        return [], "Prepared index is incomplete or stale; no cached vectors were used."
    query = model.embed(question, is_query=True)
    if query is None:
        return [], "The local embedding model could not encode the query."
    # Only six best IDs and one bounded vector in memory, not an all-corpus list or texts.
    heap: list[tuple[float, int]] = []
    scoped = f" and {SCOPE_SQL}" if scope is not None else ""
    stream = conn.execute(
        f"select c.id,e.vector,e.source_digest,e.vector_digest {_FROM} "
        f"join related_index_entry e on e.chunk_id=c.id "
        f"where {_NATIVE} and e.edition_sha=d.sha256 and e.vector is not null{scoped}",
        scope or (),
    )
    layout = struct.Struct(f"<{model.dimensions}f")
    for row in stream:
        if (
            not isinstance(row["vector"], bytes)
            or len(row["vector"]) != layout.size
            or not isinstance(row["source_digest"], str)
            or _vector_digest(model, row["source_digest"], row["vector"]) != row["vector_digest"]
        ):
            return [], "Prepared vector data is malformed; no cached vectors were used."
        values = layout.unpack(row["vector"])
        norm = sum(value * value for value in values)
        if not math.isfinite(norm) or abs(norm - 1) > 0.005:
            return [], "Prepared vector data is malformed; no cached vectors were used."
        score = sum(a * b for a, b in zip(values, query, strict=True))
        if score < COSINE_FLOOR or row["id"] in excluded:
            continue
        key = (score, -row["id"])
        if len(heap) < MAX_RESULTS:
            heapq.heappush(heap, key)
        elif key > heap[0]:
            heapq.heapreplace(heap, key)
    finalists = []
    for _, neg_id in sorted(heap, reverse=True):
        row = conn.execute(
            "select c.*,d.title,d.sha256,d.kind,d.scanned,e.source_digest "
            f"{_FROM} join related_index_entry e on e.chunk_id=c.id "
            f"where {_NATIVE} and e.edition_sha=d.sha256 and c.id=?",
            (-neg_id,),
        ).fetchone()
        if (
            row is None
            or len(row["text"]) > MAX_CHUNK_TEXT
            or _source_digest(dict(row)) != row["source_digest"]
        ):
            return [], "Prepared source binding changed; no cached vectors were used."
        finalists.append(dict(row))
    if before.revision != status(conn, model).revision:
        return [], "Prepared index changed during search; no cached vectors were used."
    return finalists, (
        f"Prepared local vector index: {before.vector_chunks}/{before.total_chunks} native paragraphs "
        f"have vectors ({model.digest[:12]})."
    )


def verify_hits(conn: sqlite3.Connection, rows: list[dict]) -> list[dict]:
    """Verify selected native PDF bytes and exact indexed spans, with an aggregate I/O budget."""
    by_document: dict[int, list[dict]] = {}
    for row in rows:
        if row["kind"] == "pdf" and not row["scanned"]:
            by_document.setdefault(row["document_id"], []).append(row)
    keep = set()
    budget = PROOF_BYTES
    for document_id, group in by_document.items():
        current = conn.execute(
            "select path,sha256,kind,scanned from document where id=?", (document_id,)
        ).fetchone()
        if (
            not current
            or current["kind"] != "pdf"
            or current["scanned"]
            or any(row["sha256"] != current["sha256"] for row in group)
        ):
            continue
        try:
            path = local_source_path(current["path"], canonical=True)
            data = path.stat()
            if not stat.S_ISREG(data.st_mode) or not 0 < data.st_size <= budget:
                continue
            budget -= data.st_size
            # Limit each read to the already-reserved size, not a fresh 32 MiB per file.
            content = indexed_pdf(dict(current), include_bytes=True, max_bytes=data.st_size)
            if content is None:
                continue
            pages = extract_selected_pages(content, {row["page"] for row in group})
            keep.update(
                row["id"]
                for row in group
                if 0 <= row["char_start"] < row["char_end"] <= len(pages.get(row["page"], ""))
                and pages[row["page"]][row["char_start"] : row["char_end"]] == row["text"]
            )
        except (OSError, ValueError, LibraryError, ExtractError):
            continue
    return [row for row in rows if row["id"] in keep]
