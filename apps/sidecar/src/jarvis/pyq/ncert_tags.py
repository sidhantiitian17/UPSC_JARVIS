"""Local edition-bound lexical *suggestions*, never examiner-source or verified claims."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.library import annotations
from jarvis.library.source_proof import local_source_path, verify_exact_chunks
from jarvis.pyq.ncert_ledger import validate_ledger
from jarvis.pyq.ncert_match import choose

KEY = "ncert_tags_v1:rows"
EPOCH = "ncert_tags_v1:epoch"
SESSION = uuid4().hex
MAX_ROWS = 5000
METHOD = "same-language-lexical"
COVERAGE = "native text only; not complete corpus"


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _read(conn: sqlite3.Connection, key: str, default):
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    if row is None:
        return default
    raw = row[0]
    if not isinstance(raw, str) or len(raw.encode()) > 2_000_000:
        raise ValueError("Invalid local tag ledger.")
    return json.loads(raw)


def _write(conn: sqlite3.Connection, key: str, value: object) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, json.dumps(value, ensure_ascii=False, separators=(",", ":"))),
    )


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (KEY,))
    _write(conn, EPOCH, uuid4().hex)


def _ledger(conn: sqlite3.Connection) -> list[dict]:
    return validate_ledger(_read(conn, KEY, []))


def count(conn: sqlite3.Connection) -> int:
    return len(_ledger(conn))


def roster(conn: sqlite3.Connection, year: int, paper: str) -> list[dict]:
    rows = conn.execute(
        "select id question_id,year,paper,number from pyq where phase='prelims' "
        "and year=? and paper=? order by number,id limit 101",
        (year, paper),
    ).fetchall()
    if len(rows) > 100:
        raise ValueError("Too many local rows for this paper; select a smaller batch.")
    return [dict(r) for r in rows]


def _q(conn: sqlite3.Connection, identifier: str) -> dict | None:
    row = conn.execute("select * from pyq where id=?", (identifier,)).fetchone()
    return dict(row) if row else None


def _eligible(conn: sqlite3.Connection, q: dict | None) -> bool:
    if (
        not q
        or q["phase"] != "prelims"
        or q["paper"] != "gs-paper-1"
        or q["status"] not in ("parsed", "reviewed", "verified")
        or not q["stem"].strip()
    ):
        return False
    if conn.execute("select 1 from platform_report where kind='pyq' and target=?", (q["id"],)).fetchone():
        return False
    return (
        conn.execute(
            "select count(*) from pyq where phase=? and year=? and paper=? and number=?",
            (q["phase"], q["year"], q["paper"], q["number"]),
        ).fetchone()[0]
        == 1
    )


def _current_rows(conn: sqlite3.Connection, document_id: int) -> tuple[list[dict], str | None]:
    doc = conn.execute("select sha256 from document where id=?", (document_id,)).fetchone()
    if not doc:
        return [], None
    rows = [
        dict(r)
        for r in conn.execute(
            "select c.*,d.sha256,d.path,d.kind,d.scanned from chunk c "
            "join document d on d.id=c.document_id where d.id=? order by c.page,c.ordinal limit 513",
            (document_id,),
        )
    ]
    if not rows or len(rows) > 512:
        return [], doc["sha256"]
    try:
        local_source_path(rows[0]["path"], canonical=True)
    except OSError:
        return [], doc["sha256"]
    if not verify_exact_chunks(rows):
        return [], doc["sha256"]
    return rows, doc["sha256"]


def preview(conn: sqlite3.Connection, document_id: int, question_ids: list[str]) -> dict:
    if (
        not 1 <= len(question_ids) <= 100
        or len(set(question_ids)) != len(question_ids)
        or any(not 1 <= len(i) <= 128 for i in question_ids)
    ):
        raise ValueError("Select 1–100 distinct local question IDs.")
    chunks, sha = _current_rows(conn, document_id)
    qs = []
    public = []
    for identifier in question_ids:
        q = _q(conn, identifier)
        revision = digest(q)
        item = {
            "question_id": identifier,
            "year": q["year"] if q else None,
            "paper": q["paper"] if q else None,
            "number": q["number"] if q else None,
            "status": "unprocessed",
            "page": None,
            "chunk_id": None,
            "ordinal": None,
            "source_digest": None,
        }
        if chunks and _eligible(conn, q):
            status, c = choose(q["stem"], chunks)
            item["status"] = status
            if c is not None:
                proof = annotations.verified_identity(c)
                item.update(
                    status="suggested",
                    page=c["page"],
                    ordinal=c["ordinal"],
                    chunk_id=c["id"],
                    source_digest=proof["source_digest"],
                )
        public.append(item)
        qs.append(revision)
    seal = digest(
        [
            SESSION,
            _read(conn, EPOCH, ""),
            document_id,
            sha,
            question_ids,
            qs,
            public,
            [annotations.verified_identity(r)["source_digest"] for r in chunks],
        ]
    )
    return {
        "digest": seal,
        "document_id": document_id,
        "book_sha256": sha,
        "rows": public,
        "method": METHOD,
        "coverage": COVERAGE,
    }


def install(
    conn: sqlite3.Connection, document_id: int, question_ids: list[str], expected_digest: str, confirmed: bool
) -> dict:
    if confirmed is not True:
        raise ValueError("Explicit owner confirmation is required.")
    with transaction(conn):
        current = preview(conn, document_id, question_ids)
        if current["digest"] != expected_digest:
            raise annotations.AnnotationConflict("Preview changed. Review again.")
        rows = _ledger(conn)
        by_key = {(r["document_id"], r["row"]["question_id"]): r for r in rows}
        for item in current["rows"]:
            if item["status"] != "suggested":
                continue
            by_key[(document_id, item["question_id"])] = {
                "document_id": document_id,
                "sha": current["book_sha256"],
                "revision": digest(_q(conn, item["question_id"])),
                "row": item,
            }
        updated = list(by_key.values())
        if len(updated) > MAX_ROWS or len(json.dumps(updated).encode()) > 2_000_000:
            raise ValueError("Local tag ledger cap reached; nothing was saved.")
        _write(conn, KEY, validate_ledger(updated))
        return current


def _proof(conn: sqlite3.Connection, entry: dict, originals: dict[int, dict]) -> dict:
    row = entry["row"]
    q = _q(conn, row["question_id"])
    if not _eligible(conn, q) or digest(q) != entry["revision"]:
        raise annotations.AnnotationConflict("Question changed; review again.")
    c = originals.get(row["chunk_id"])
    if c is None:
        raise annotations.AnnotationConflict("Local source unavailable.")
    p = annotations.verified_identity(c)
    if (
        p["book_sha256"] != entry["sha"]
        or p["source_digest"] != row["source_digest"]
        or any(row[k] != q[k] for k in ("year", "paper", "number"))
        or any(row[k] != p[k] for k in ("page", "ordinal", "chunk_id"))
    ):
        raise annotations.AnnotationConflict("Source changed; review again.")
    return p


def listing(conn: sqlite3.Connection, document_id: int) -> dict:
    rows = []
    stale = 0
    chunks, _ = _current_rows(conn, document_id)
    originals = {r["id"]: r for r in chunks}
    for entry in _ledger(conn):
        if entry["document_id"] != document_id:
            continue
        try:
            _proof(conn, entry, originals)
        except (KeyError, annotations.AnnotationConflict):
            stale += 1
        else:
            rows.append(entry["row"])
    return {"rows": rows, "stale": stale}


def open_tag(conn: sqlite3.Connection, document_id: int, question_id: str) -> dict:
    chunks, _ = _current_rows(conn, document_id)
    originals = {r["id"]: r for r in chunks}
    for entry in _ledger(conn):
        if entry["document_id"] == document_id and entry["row"]["question_id"] == question_id:
            p = _proof(conn, entry, originals)
            from jarvis.pyq.ncert_question_source import checked_question

            return {
                "row": entry["row"],
                "passage": p,
                "quote": p["quote"],
                "question": checked_question(conn, question_id),
            }
    raise KeyError(question_id)


def page_overlays(conn: sqlite3.Connection, document_id: int, page: int, book_sha256: str) -> dict:
    """Bounded local paragraph identities only. Never fetch question content automatically."""
    chunks, current_sha = _current_rows(conn, document_id)
    if current_sha != book_sha256:
        raise annotations.AnnotationConflict("Loaded PDF edition changed.")
    originals = {r["id"]: r for r in chunks}
    candidates = [e for e in _ledger(conn) if e["document_id"] == document_id and e["row"]["page"] == page]
    items = []
    for entry in candidates[:20]:
        try:
            proof = _proof(conn, entry, originals)
        except (KeyError, annotations.AnnotationConflict):
            continue
        items.append({"row": entry["row"], "passage": proof})
    return {"items": items, "truncated": len(candidates) > 20}
