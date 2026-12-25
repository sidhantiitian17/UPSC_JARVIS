"""M6.10/M6.14 remainders: bouncer suggestions and a source-bound statement trainer.

Statement trainer honesty rules: statements are exact lines from a book the
owner has studied, anchored to a verified PYQ's topic; the one false statement
differs from its exact source line only in a mutated number, so the count key
is recomputed in code and every verdict shows the verbatim source line. No
matching studied source line means no question is served -- never a fictional
or unsourced fallback. Generated practice is never labelled official/verified.

Bouncer suggestions are advisory only: each carries human-readable reasons and
nothing is saved until the owner confirms through the existing bouncer mark.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3

from jarvis.library.service import LibraryError, indexed_pdf
from jarvis.pyq import bouncers, sources
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import PyqError, get_question

LABEL = (
    "Generated practice from your studied book and a verified PYQ — "
    "not an official UPSC question and not verified."
)
_NO_SOURCE = (
    "No line in a book you have studied matches this PYQ yet, so no statement "
    "question can be built. Study the topic in your book first — bina source, no question."
)
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_SENTENCE = re.compile(r"[^.!?]+[.!?]")
_EXTREME = re.compile(r"\b(only|always|never|all|none|every)\b", re.IGNORECASE)
_NEGATIVE = re.compile(r"\b(not correct|incorrect|not true)\b", re.IGNORECASE)
_MAX_CHUNKS = 400


def _studied_chunks(
    conn: sqlite3.Connection, verified: dict[int, bool] | None = None
) -> list[dict]:
    """Cached chunks only from books whose native PDF is still the indexed edition.

    A deleted/moved file or a replaced edition proves nothing about the
    cached lines, so those chunks are excluded. ``verified`` memoises the
    per-document proof within one request only.
    """
    rows = conn.execute(
        "select c.id, c.document_id, c.page, c.text, d.title, d.path, d.sha256 as book_sha256 "
        "from chunk c join document d on d.id = c.document_id "
        "where c.document_id in (select document_id from study_session) "
        "order by c.document_id, c.page, c.ordinal limit ?",
        (_MAX_CHUNKS,),
    )
    if verified is None:
        verified = {}
    out = []
    for row in rows:
        chunk = dict(row)
        doc_id = chunk["document_id"]
        if doc_id not in verified:
            try:
                indexed_pdf({"path": chunk["path"], "sha256": chunk["book_sha256"]})
                verified[doc_id] = True
            except LibraryError:
                verified[doc_id] = False
        if verified[doc_id]:
            out.append(chunk)
    return out


def _candidate_lines(
    conn: sqlite3.Connection, terms: list[str], verified: dict[int, bool] | None = None
) -> list[dict]:
    """Exact studied-book lines mentioning the PYQ topic, best overlap first."""
    term_set = set(terms)
    out: list[dict] = []
    seen: set[str] = set()
    for chunk in _studied_chunks(conn, verified):
        for match in _SENTENCE.finditer(chunk["text"]):
            line = match.group(0).strip()
            if not 40 <= len(line) <= 280 or line in seen:
                continue
            matched = term_set & set(sources._terms(line))
            if not matched:
                continue
            seen.add(line)
            out.append(
                {
                    "line": line,
                    "title": chunk["title"],
                    "page": chunk["page"],
                    "chunk_id": chunk["id"],
                    "book_sha256": chunk["book_sha256"],
                    "matched": len(matched),
                }
            )
    out.sort(key=lambda c: (-c["matched"], c["chunk_id"], c["line"]))
    return out


def _mutate(line: str) -> str | None:
    match = _NUMBER.search(line)
    if match is None:
        return None
    value = float(match.group(0))
    mutated = value + 3
    text = str(int(mutated)) if mutated.is_integer() else str(mutated)
    return line[: match.start()] + text + line[match.end() :]


def _build_round(
    conn: sqlite3.Connection, q: dict, variant: int, verified: dict[int, bool] | None = None
) -> dict | None:
    terms = sources._terms(q["stem"][:4096])[:24]
    candidates = _candidate_lines(conn, terms, verified)
    if len(candidates) < 3:
        return None
    start = variant % max(1, len(candidates) - 2)
    picked = candidates[start : start + 3]
    if len(picked) < 3:
        picked = candidates[:3]
    # Prefer a round with exactly one number-mutated false statement.
    if not any(_NUMBER.search(c["line"]) for c in picked):
        numeric = next((c for c in candidates if _NUMBER.search(c["line"]) and c not in picked), None)
        if numeric is not None:
            picked = [*picked[:2], numeric]
    statements = []
    mutated_done = False
    for cand in picked:
        false_text = None if mutated_done else _mutate(cand["line"])
        if false_text is not None and false_text != cand["line"]:
            mutated_done = True
            statements.append({"statement": false_text, "truth": False, "source": cand})
        else:
            statements.append({"statement": cand["line"], "truth": True, "source": cand})
    # Deterministic shuffle so the false statement is not always first.
    seed = hashlib.sha256(f"{q['id']}:{variant}".encode()).digest()
    statements.sort(key=lambda s: hashlib.sha256(seed + s["statement"].encode()).digest())
    # Bound to the exact question revision and each source's identity
    # (book edition digest + chunk + page + exact line), so an edited
    # question or a swapped source can never honour a stale round.
    fingerprint = hashlib.sha256(
        json.dumps(
            [
                q["id"],
                question_revision(q),
                variant,
                [
                    [
                        s["statement"],
                        s["truth"],
                        s["source"]["book_sha256"],
                        s["source"]["chunk_id"],
                        s["source"]["page"],
                        s["source"]["line"],
                    ]
                    for s in statements
                ],
            ]
        ).encode()
    ).hexdigest()
    return {"statements": statements, "fingerprint": fingerprint}


def _eligible(
    conn: sqlite3.Connection, qid: str | None, verified: dict[int, bool] | None = None
) -> dict | None:
    if qid:
        q = get_question(conn, qid)
        return q if bouncers._can_mark(q) else None
    rows = conn.execute(
        "select id from pyq where phase='prelims' and paper='gs-paper-1' and status='verified' "
        "order by year desc, number, id limit 200"
    )
    for row in rows:
        q = get_question(conn, row["id"])
        if bouncers._can_mark(q) and _build_round(conn, q, 0, verified) is not None:
            return q
    return None


def statement_round(conn: sqlite3.Connection, qid: str | None = None, variant: int = 0) -> dict:
    verified: dict[int, bool] = {}
    q = _eligible(conn, qid, verified)
    built = _build_round(conn, q, variant, verified) if q is not None else None
    if q is None or built is None:
        return {
            "available": False,
            "reason": _NO_SOURCE,
            "label": LABEL,
            "pyq": None,
            "statements": [],
            "choices": [0, 1, 2, 3],
            "fingerprint": None,
            "variant": variant,
        }
    return {
        "available": True,
        "reason": None,
        "label": LABEL,
        "pyq": {
            "question_id": q["id"],
            "year": q["year"],
            "number": q["number"],
            "page": q["page"],
            "stem": q["stem"],
        },
        "statements": [s["statement"] for s in built["statements"]],
        "choices": [0, 1, 2, 3],
        "fingerprint": built["fingerprint"],
        "variant": variant,
    }


def check_statement_round(
    conn: sqlite3.Connection,
    qid: str,
    fingerprint: str,
    chosen_count: int | None,
    marks: list[bool | None] | None = None,
    variant: int = 0,
) -> dict:
    verified: dict[int, bool] = {}
    q = _eligible(conn, qid, verified)
    built = _build_round(conn, q, variant, verified) if q is not None else None
    if built is None or built["fingerprint"] != fingerprint:
        raise PyqError("This statement round changed or its source is gone. Start a fresh round.")
    if chosen_count is not None and chosen_count not in (0, 1, 2, 3):
        raise PyqError("Choose a count from 0 to 3, or skip.")
    if marks is not None and len(marks) != len(built["statements"]):
        raise PyqError("Mark each statement true, false, or leave it unsure.")
    verdicts = []
    for index, item in enumerate(built["statements"]):
        mark = marks[index] if marks is not None else None
        verdicts.append(
            {
                "statement": item["statement"],
                "truth": item["truth"],
                "mark": mark,
                "mark_correct": None if mark is None else mark == item["truth"],
                "source": {
                    "title": item["source"]["title"],
                    "page": item["source"]["page"],
                    "chunk_id": item["source"]["chunk_id"],
                    "book_sha256": item["source"]["book_sha256"],
                    "line": item["source"]["line"],
                },
            }
        )
    correct_count = sum(1 for v in verdicts if v["truth"])
    outcome = (
        "skipped" if chosen_count is None else "correct" if chosen_count == correct_count else "incorrect"
    )
    return {
        "outcome": outcome,
        "chosen_count": chosen_count,
        "correct_count": correct_count,
        "verdicts": verdicts,
        "label": LABEL,
    }


def _has_studied_source(
    conn: sqlite3.Connection, q: dict, verified: dict[int, bool] | None = None
) -> bool:
    saved = conn.execute(
        "select 1 from link where src_type='pyq' and src_id=? and dst_type='chunk' and kind='source'",
        (q["id"],),
    ).fetchone()
    if saved is not None:
        return True
    terms = set(sources._terms(q["stem"][:4096])[:24])
    if len(terms) < 2:
        return False
    return any(len(terms & set(sources._terms(c["text"]))) >= 2 for c in _studied_chunks(conn, verified))


def bouncer_suggestions(conn: sqlite3.Connection, limit: int = 10) -> list[dict]:
    limit = max(1, min(limit, 25))
    saved = {
        row["src_id"]
        for row in conn.execute(
            "select distinct src_id from link where src_type='pyq' and dst_type='pyq_bouncer' "
            "and kind='owner_selection'"
        )
    }
    rows = conn.execute(
        "select id from pyq where phase='prelims' and paper='gs-paper-1' and status='verified' "
        "order by year desc, number, id limit 500"
    )
    out: list[dict] = []
    verified: dict[int, bool] = {}
    for row in rows:
        q = get_question(conn, row["id"])
        if q["id"] in saved or not bouncers._can_mark(q):
            continue
        reasons: list[str] = []
        score = 0
        if not _has_studied_source(conn, q, verified):
            score += 2
            reasons.append("No passage in your studied books matches this question yet.")
        attempts = conn.execute(
            "select outcome, elapsed_seconds from pyq_practice_attempt where pyq_id=?", (q["id"],)
        ).fetchall()
        outcomes = [a["outcome"] for a in attempts]
        if "skipped" in outcomes:
            score += 2
            reasons.append("You skipped it in practice before — skip instinct is worth training here.")
        if "incorrect" in outcomes:
            score += 1
            reasons.append("You attempted it and got it wrong before.")
        elapsed = [a["elapsed_seconds"] for a in attempts if a["elapsed_seconds"]]
        if elapsed and sum(elapsed) / len(elapsed) > 120:
            score += 1
            reasons.append("It took you over two minutes on average — a costly attempt in the hall.")
        numbers = _NUMBER.findall(q["stem"] + " " + " ".join(q["options"]))
        if len(numbers) >= 3:
            score += 1
            reasons.append("Date/number-heavy: recall-or-skip, elimination rarely saves it.")
        if any(_EXTREME.search(option) for option in q["options"]):
            score += 1
            reasons.append("Extreme-word options (only/always/never) make it a trap-prone guess.")
        if _NEGATIVE.search(q["stem"]):
            score += 1
            reasons.append("Negative stem (not correct / incorrect) — easy to misread under time.")
        if len(q["stem"]) > 600:
            score += 1
            reasons.append("Very long stem: reading it fully costs time other questions need.")
        if score >= 3 and len(reasons) >= 2:
            out.append(
                {
                    "question_id": q["id"],
                    "stem": q["stem"],
                    "year": q["year"],
                    "number": q["number"],
                    "page": q["page"],
                    "score": score,
                    "reasons": reasons,
                }
            )
    out.sort(key=lambda s: (-s["score"], -s["year"], s["number"]))
    return out[:limit]
