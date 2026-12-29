"""M6.10/M6.14 remainders: bouncer suggestions and a source-bound statement trainer.

Statement trainer honesty rules: statements are exact lines from a book the
owner has used in a completed study session, anchored to a verified PYQ's topic;
an altered statement differs from its exact source line in a number. This is
source matching, not factual truth; the count key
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
from dataclasses import dataclass

from jarvis.gate.scoring import awaiting_gate_session_id
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.library.service import LibraryError, indexed_pdf
from jarvis.library.source_proof import local_source_path
from jarvis.pyq import bouncers, sources
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import PyqError, get_question

LABEL = (
    "Generated source-match practice from a native PDF used in a completed study session "
    "and a verified PYQ — "
    "not an official UPSC question and not verified as factual truth or page-level study."
)
_NO_SOURCE = (
    "No current edition-checked line in a studied book matches this PYQ within the proof limit. "
    "No statement round is available; study the topic and refresh."
)
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_SENTENCE = re.compile(r"[^\n.!?]+(?:\.(?=\d)[^\n.!?]+)*[.!?]")
_EXTREME = re.compile(r"\b(only|always|never|all|none|every)\b", re.IGNORECASE)
_NEGATIVE = re.compile(r"\b(not correct|incorrect|not true)\b", re.IGNORECASE)
_MAX_CHUNKS = 400
_MAX_PROOF_BYTES = 32 << 20
_MAX_PROOF_PAGES = 64
_MAX_PROOF_BOOKS = 16


@dataclass
class _Proof:
    # One bounded, coherent read per logical request, reused for all PYQ candidates.
    chunks: list[dict] | None = None


def _studied_chunks(conn: sqlite3.Connection, verified: _Proof | None = None) -> list[dict]:
    """Only exact cached spans of current native PDF pages, within one request budget.

    A completed session establishes book-level context, not that a given page was studied.
    A cached chunk alone, scanned/corrected text, or a moved/changed edition proves nothing.
    """
    verified = verified if verified is not None else _Proof()
    if verified.chunks is not None:
        return verified.chunks
    rows = conn.execute(
        "select c.id, c.document_id, c.page, c.text, c.char_start, c.char_end, "
        "d.title, d.path, d.sha256 as book_sha256, d.page_count "
        "from chunk c join document d on d.id = c.document_id "
        "where d.kind='pdf' and d.scanned=0 and c.document_id in "
        "(select document_id from study_session where status='done') "
        "order by c.document_id, c.page, c.ordinal limit ?",
        (_MAX_CHUNKS,),
    )
    groups: dict[int, list[dict]] = {}
    for row in rows:
        groups.setdefault(row["document_id"], []).append(dict(row))
    budget, page_budget = _MAX_PROOF_BYTES, _MAX_PROOF_PAGES
    out = []
    for group in list(groups.values())[:_MAX_PROOF_BOOKS]:
        if budget <= 0 or page_budget <= 0:
            break
        doc = group[0]
        pages = sorted({c["page"] for c in group if 1 <= c["page"] <= (doc["page_count"] or 0)})
        pages = set(pages[:page_budget])
        if not pages:
            continue
        try:
            path = local_source_path(doc["path"], canonical=True)
            size = path.stat().st_size
            if not 0 < size <= budget:
                continue
            # Reserve even a failed read, so corrupt or swapped files cannot multiply I/O.
            budget -= size
            page_budget -= len(pages)
            content = indexed_pdf(
                {"path": doc["path"], "sha256": doc["book_sha256"]},
                include_bytes=True, max_bytes=size,
            )
            if content is None:
                continue
            extracted = extract_selected_pages(content, pages)
        except (OSError, LibraryError, ExtractError):
            continue
        for chunk in group:
            page = extracted.get(chunk["page"])
            start, end = chunk["char_start"], chunk["char_end"]
            if page is not None and 0 <= start < end <= len(page) and page[start:end] == chunk["text"]:
                out.append(chunk)
    verified.chunks = out
    return out


def _candidate_lines(
    conn: sqlite3.Connection, terms: list[str], verified: _Proof | None = None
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
    conn: sqlite3.Connection, q: dict, variant: int, verified: _Proof | None = None
) -> dict | None:
    terms = sources._terms(q["stem"][:4096])[:24]
    candidates = _candidate_lines(conn, terms, verified)
    if len(candidates) < 3:
        return None
    start = variant % max(1, len(candidates) - 2)
    picked = candidates[start : start + 3]
    if len(picked) < 3:
        picked = candidates[:3]
    # Prefer a round with exactly one number-altered statement.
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
    # Deterministic shuffle so the altered statement is not always first.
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
    conn: sqlite3.Connection, qid: str | None, verified: _Proof | None = None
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
    if awaiting_gate_session_id(conn) is not None:
        raise PyqError("Finish the waiting recall check before opening source practice.")
    verified = _Proof()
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
    if awaiting_gate_session_id(conn) is not None:
        raise PyqError("Finish the waiting recall check before opening source practice.")
    verified = _Proof()
    q = _eligible(conn, qid, verified)
    built = _build_round(conn, q, variant, verified) if q is not None else None
    if built is None or built["fingerprint"] != fingerprint:
        raise PyqError("This statement round changed or its source is gone. Start a fresh round.")
    if chosen_count is not None and chosen_count not in (0, 1, 2, 3):
        raise PyqError("Choose a count from 0 to 3, or skip.")
    if marks is not None and len(marks) != len(built["statements"]):
        raise PyqError("Mark each statement as matching, altered, or leave it unsure.")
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
    conn: sqlite3.Connection, q: dict, verified: _Proof | None = None
) -> bool:
    saved = {
        row["dst_id"] for row in conn.execute(
            "select dst_id from link where src_type='pyq' and src_id=? "
            "and dst_type='chunk' and kind='source'",
            (q["id"],),
        )
    }
    chunks = _studied_chunks(conn, verified)
    if any(str(c["id"]) in saved for c in chunks):
        return True
    terms = set(sources._terms(q["stem"][:4096])[:24])
    if len(terms) < 2:
        return False
    return any(len(terms & set(sources._terms(c["text"]))) >= 2 for c in chunks)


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
    verified = _Proof()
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
