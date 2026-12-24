"""Local reading suggestions by lexical overlap; never an answer or semantic verdict."""

from __future__ import annotations

import re
import sqlite3

from jarvis.db.migrate import transaction
from jarvis.library.service import get_document, indexed_pdf, search
from jarvis.pyq.practice import current_scored_receipt_question
from jarvis.pyq.service import PyqError, get_question, has_official_paper

DEFAULT_COVERAGE = 0.25
MIN_COVERAGE = 0.1
MAX_RESULTS = 10
_CANDIDATE_LIMIT = 100
_MAX_STEM_CHARS = 4096
_MAX_TERMS = 24
_TERM = re.compile(r"[^\W_]+")
_STOP_TERMS = frozenset(
    "about above among answer below consider correct following given incorrect likely "
    "match option select statement statements regarding their there these those under "
    "which while with would only one two first second".split()
)


def _terms(text: str) -> list[str]:
    tokens = _TERM.findall(text.casefold())
    return list(dict.fromkeys(t for t in tokens if 4 <= len(t) <= 40 and t not in _STOP_TERMS))


def _question_terms(conn: sqlite3.Connection, qid: str) -> list[str]:
    question = get_question(conn, qid)
    if question["status"] != "verified":
        raise PyqError("Local passages are available only for a verified question.")
    if not has_official_paper(question["source_url"], question["source_sha256"]):
        raise PyqError("A verified question needs an official UPSC PDF URL and source digest.")
    return _terms(question["stem"][:_MAX_STEM_CHARS])[:_MAX_TERMS]


def _passage(row: dict, terms: list[str], title: str) -> dict:
    passage_terms = set(_terms(row["text"]))
    matched = [term for term in terms if term in passage_terms]
    return {
        "chunk_id": row["id"],
        "document_id": row["document_id"],
        "page": row["page"],
        "char_start": row["char_start"],
        "char_end": row["char_end"],
        "text": row["text"],
        "title": title,
        "matched_terms": matched,
        "coverage": len(matched) / len(terms) if terms else 0.0,
    }


def _saved(conn: sqlite3.Connection, qid: str, terms: list[str]) -> list[dict]:
    return [
        _passage(dict(row), terms, row["title"])
        for row in conn.execute(
            "select c.*, d.title from link l join chunk c on cast(c.id as text) = l.dst_id "
            "join document d on d.id = c.document_id "
            "where l.src_type = 'pyq' and l.src_id = ? and l.dst_type = 'chunk' and l.kind = 'source' "
            "order by l.weight desc, c.id limit ?",
            (qid, MAX_RESULTS),
        )
    ]


def _matching_passages(
    conn: sqlite3.Connection, terms: list[str], min_coverage: float, exclude: set[int]
) -> list[dict]:
    if len(terms) < 2:
        return []
    # Reuse the Library's bounded FTS5/BM25 shortlist. Score only stem overlap, never distractor options.
    rows = [r for r in search(conn, " ".join(terms), _CANDIDATE_LIMIT) if r["id"] not in exclude]
    if not rows:
        return []
    doc_ids = tuple(dict.fromkeys(r["document_id"] for r in rows))
    placeholders = ",".join("?" for _ in doc_ids)
    titles = dict(conn.execute(f"select id,title from document where id in ({placeholders})", doc_ids))
    passages = [_passage(row, terms, titles[row["document_id"]]) for row in rows]
    # The sort is stable: equal coverage retains the search index's relevance order.
    return sorted(
        (p for p in passages if len(p["matched_terms"]) >= 2 and p["coverage"] >= min_coverage),
        key=lambda p: -p["coverage"],
    )


def matches(
    conn: sqlite3.Connection, qid: str, limit: int = 5, min_coverage: float = DEFAULT_COVERAGE
) -> dict:
    terms = _question_terms(conn, qid)
    saved = _saved(conn, qid, terms)
    candidates = _matching_passages(conn, terms, min_coverage, {p["chunk_id"] for p in saved})
    return {"saved": saved, "suggestions": candidates[:limit]}


def compare(conn: sqlite3.Connection, qid: str, chunk_ids: list[int]) -> dict:
    if len(chunk_ids) not in {2, 3} or len(set(chunk_ids)) != len(chunk_ids):
        raise PyqError("Compare two or three different saved passages.")
    terms = _question_terms(conn, qid)
    saved = {p["chunk_id"]: p for p in _saved(conn, qid, terms)}
    if any(cid not in saved for cid in chunk_ids):
        raise PyqError("Save every passage for this question before comparing.")

    checked: dict[int, str] = {}
    result = []
    for cid in chunk_ids:
        passage = saved[cid]
        doc_id = passage["document_id"]
        if doc_id not in checked:
            doc = get_document(conn, doc_id)
            if doc is None:
                raise PyqError("One of the saved sources is no longer in the library.")
            indexed_pdf(doc)
            checked[doc_id] = doc["sha256"]
        result.append({**passage, "book_sha256": checked[doc_id]})
    q = get_question(conn, qid)
    return {
        "year": q["year"],
        "tags": [t for t in q["tags"] if t["status"] == "accepted"],
        "passages": result,
    }


def save(conn: sqlite3.Connection, qid: str, chunk_id: int) -> dict:
    with transaction(conn):
        terms = _question_terms(conn, qid)
        saved = _saved(conn, qid, terms)
        saved_ids = {p["chunk_id"] for p in saved}
        if chunk_id not in saved_ids:
            if len(saved) >= MAX_RESULTS:
                raise PyqError(f"Save at most {MAX_RESULTS} passages for one question.")
            candidates = _matching_passages(conn, terms, MIN_COVERAGE, saved_ids)
            score = next((p["coverage"] for p in candidates if p["chunk_id"] == chunk_id), None)
            if score is None:
                raise PyqError("This passage is not a current match. Find local passages again.")
            conn.execute(
                "insert into link(src_type,src_id,dst_type,dst_id,kind,weight) "
                "values ('pyq',?,'chunk',?,'source',?)",
                (qid, str(chunk_id), score),
            )
        return matches(conn, qid)


def remove(conn: sqlite3.Connection, qid: str, chunk_id: int) -> dict:
    with transaction(conn):
        _question_terms(conn, qid)
        conn.execute(
            "delete from link where src_type='pyq' and src_id=? and dst_type='chunk' "
            "and dst_id=? and kind='source'",
            (qid, str(chunk_id)),
        )
        return matches(conn, qid)


def receipt_matches(conn: sqlite3.Connection, aid: str) -> dict:
    """Read-only snapshot, with every displayed candidate checked against its imported PDF."""
    with transaction(conn):
        qid = current_scored_receipt_question(conn, aid)
        result = matches(conn, qid)
        checked: dict[int, str] = {}
        for group in ("saved", "suggestions"):
            for passage in result[group]:
                doc_id = passage["document_id"]
                if doc_id not in checked:
                    doc = get_document(conn, doc_id)
                    if doc is None:
                        raise PyqError("A candidate document is no longer in the library.")
                    indexed_pdf(doc)
                    checked[doc_id] = doc["sha256"]
                passage["book_sha256"] = checked[doc_id]
        return {"attempt_id": aid, "question_id": qid, **result}
