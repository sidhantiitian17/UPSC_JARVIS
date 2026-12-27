"""Answers from an official UPSC key, applied only after the owner confirms series and question order.

The app never works out an answer. It copies letters from the key the owner chose, records where they came
from, and can take them back. An applied answer is owner confirmed; it does not verify a question.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import sqlite3
from datetime import UTC, datetime
from io import StringIO

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_pages
from jarvis.pyq.booklets import PAPERS
from jarvis.pyq.provenance import CHOICES, question_revision
from jarvis.pyq.repair import TOTALS, booklet_id
from jarvis.pyq.segment import HOLD_FLAGS
from jarvis.pyq.service import PyqError, has_official_paper, open_prelims, retire_practice_review

KEY_PREFIX = "pyq_answer_key:"
SERIES = ("A", "B", "C", "D")
DROPPED = "x"
_DROP_WORDS = {"x", "*", "dropped", "deleted", "cancelled", "canceled", "withdrawn"}
_PAIR = re.compile(r"(?<![\w.])(\d{1,3})[\s.):\-]+([A-DX*])(?![\w])")
_SERIES = re.compile(r"\bSERIES\W{0,5}([A-D])\b")
_PAPER = re.compile(r"\bPAPER\W{0,3}(II|I|2|1)\b")

# UPSC final keys, Series A page, for the pinned Series A booklets. The same letters as the Practice Lab
# (booklet-keys.ts); a test keeps both copies equal.
BUILT_IN = {
    "gs25": (
        "https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-I-130526-1.pdf",
        "38ff7113344aadc2b2e4391f6a46309dea539a2cfe65cd9a2b5a27fc01f430e2",
        "BAABDCAAAACCBABCBDBCBCDDCCACCCBCBAACDCBBCDCCBBCDDACCAACDDADBDADCACCABDBCBACBAACDAABBAACDDADDCDADAAAB",
    ),
    "cs25": (
        "https://www.upsc.gov.in/uploads/2026/05/AnsKeyCivilServicesP-Exam-2025-GeneralStudies-II-130526.pdf",
        "f65bedecb46381be9ffb86c75e56684eeb834818eceda6580b4a5f90fa31791c",
        "CDDCCDCBDADADACCBCDCADADCDBDBCDABBBBBBCBBACBDCCDDCBCDDCADBBCACCCCBADDDBDDBDCCAAC",
    ),
}


class KeyConflict(PyqError):
    """The preview the owner confirmed is no longer what would be stored."""


def _complete(rows: dict[int, str], paper: str) -> dict[int, str]:
    total = TOTALS[paper]
    missing = [n for n in range(1, total + 1) if n not in rows]
    if missing or len(rows) != total:
        first = f" Question {missing[0]} is the first one missing." if missing else ""
        raise PyqError(f"The key must have exactly one row for each of the {total} questions.{first}")
    return rows


def _add(rows: dict[int, str], number: int, letter: str) -> None:
    if number in rows:
        raise PyqError(f"The key has more than one row for question {number}.")
    rows[number] = letter


def parse_csv(text: str, paper: str) -> dict[int, str]:
    rows: dict[int, str] = {}
    seen_row = False
    for i, row in enumerate(csv.reader(StringIO(text.lstrip("\ufeff")))):
        cells = [c.strip() for c in row]
        if not any(cells):
            continue
        if not seen_row and not cells[0].isdecimal():
            seen_row = True
            continue  # heading, possibly after blank lines
        seen_row = True
        if len(cells) != 2 or not cells[0].isdecimal():
            raise PyqError(f"Line {i + 1} must be a question number and one answer.")
        letter = cells[1].lower()
        if letter in _DROP_WORDS:
            letter = DROPPED
        elif letter not in CHOICES:
            raise PyqError(f"Line {i + 1} needs a, b, c or d, or X for a dropped question.")
        _add(rows, int(cells[0]), letter)
    return _complete(rows, paper)


def parse_pages(pages: list[str], year: int, paper: str, series: str) -> dict[int, str]:
    """Rows of one series. A page counts only when it names this series and no other."""
    texts = [" ".join(p.upper().split()) for p in pages]
    if sum(len(t) for t in texts) < 200:
        raise PyqError("This key is a scan without readable text. Type it into a CSV file instead.")
    if not any(str(year) in t for t in texts):
        raise PyqError(f"This key does not name the year {year}.")
    named = {("csat" if m in ("II", "2") else "gs-paper-1") for t in texts for m in _PAPER.findall(t)}
    if named != {paper}:
        raise PyqError("This key does not name the chosen paper, or names both papers.")
    rows: dict[int, str] = {}
    for text in texts:
        if set(_SERIES.findall(text)) != {series}:
            continue
        for number, letter in _PAIR.findall(text):
            if 1 <= int(number) <= TOTALS[paper]:
                _add(rows, int(number), DROPPED if letter in "X*" else letter.lower())
    if not rows:
        raise PyqError(f"No page of this key shows booklet series {series} alone.")
    return _complete(rows, paper)


def load(
    year: int,
    paper: str,
    series: str,
    *,
    url: str | None,
    csv_text: str | None = None,
    pdf: bytes | None = None,
) -> dict:
    """The chosen key as letters with its address and hash. Reads files only; needs no database."""
    if paper not in TOTALS or series not in SERIES:
        raise PyqError("Choose a Prelims paper and booklet series A, B, C or D.")
    if csv_text is None and pdf is None:
        built = BUILT_IN.get(booklet_id(year, paper) or "")
        if built is None or series != "A":
            raise PyqError("The app has no built-in key for this paper and series.")
        url, digest, letters = built
        rows = {i: letter.lower() for i, letter in enumerate(letters, 1)}
        return {"year": year, "paper": paper, "series": series, "url": url, "sha256": digest, "rows": rows,
                "built_in": True}  # fmt: skip
    if csv_text is not None and pdf is not None:
        raise PyqError("Choose either a PDF or a CSV file.")
    data = pdf if pdf is not None else csv_text.encode("utf-8")
    digest = hashlib.sha256(data).hexdigest()
    if not has_official_paper(url, digest):
        raise PyqError("Give the key's own https address on upsc.gov.in, ending in .pdf.")
    if pdf is not None:
        try:
            rows = parse_pages(extract_pages(pdf), year, paper, series)
        except ExtractError as e:
            raise PyqError("This PDF could not be read.") from e
    else:
        rows = parse_csv(csv_text, paper)
    return {"year": year, "paper": paper, "series": series, "url": url, "sha256": digest, "rows": rows,
            "built_in": False}  # fmt: skip


def _record(conn: sqlite3.Connection, year: int, paper: str) -> dict | None:
    row = conn.execute(
        "select value_json from setting where key=?", (f"{KEY_PREFIX}{year}:{paper}",)
    ).fetchone()
    return json.loads(row["value_json"]) if row else None


def _skip_reason(q: dict | None, letter: str, key: dict) -> str | None:
    if q is None:
        return "not in your question list"
    if key["built_in"] and q["source_sha256"] != PAPERS[booklet_id(key["year"], key["paper"])][1]:
        return "from a different booklet file"
    if q["status"] == "failed" or not q["stem"].strip() or len(q["options"]) != 4:
        return "text not readable yet"
    if HOLD_FLAGS & set(q["review_flags"]):
        return "compare it with the booklet first"
    if q["answer"] is not None and q["answer"] != letter:
        return "you saved a different answer"
    return None


def _plan(conn: sqlite3.Connection, key: dict) -> tuple[dict, list[tuple[dict, str]]]:
    listed = open_prelims(conn, key["year"], key["paper"], every_status=True)
    questions = {q["number"]: q for q in listed}
    counts: dict[int, int] = {}
    for q in listed:
        counts[q["number"]] = counts.get(q["number"], 0) + 1
    duplicates = {n for n, c in counts.items() if c > 1}
    record = _record(conn, key["year"], key["paper"])
    if record and (record["series"], record["url"], record["sha256"]) != (
        key["series"],
        key["url"],
        key["sha256"],
    ):
        raise PyqError("Another key is already applied to this paper. Take it back first.")
    todo, skipped, dropped, already = [], [], [], 0
    for number, letter in sorted(key["rows"].items()):
        q = questions.get(number)
        if letter == DROPPED:
            dropped.append(number)
        elif number in duplicates:
            skipped.append({"number": number, "reason": "more than one question has this number"})
        elif reason := _skip_reason(q, letter, key):
            skipped.append({"number": number, "reason": reason})
        elif q["answer"] == letter:
            already += 1
        else:
            todo.append((q, letter))
    seen = [[q["id"], question_revision(q)] for q in sorted(listed, key=lambda q: (q["number"], q["id"]))]
    token = hashlib.sha256(
        json.dumps(
            [
                key["year"],
                key["paper"],
                key["series"],
                key["url"],
                key["sha256"],
                sorted(key["rows"].items()),
                seen,
            ]
        ).encode()
    ).hexdigest()
    picks = sorted({0, len(todo) // 2, len(todo) - 1}) if todo else []
    preview = {
        "token": token,
        **{k: key[k] for k in ("year", "paper", "series", "url", "sha256")},
        "booklet_url": next((q["source_url"] for q in questions.values()), None),
        "matched": len(todo),
        "already": already,
        "dropped": dropped,
        "skipped": skipped,
        "samples": [
            {
                "number": q["number"],
                "page": q["page"],
                "stem": q["stem"],
                "options": q["options"],
                "answer": letter,
            }
            for q, letter in (todo[i] for i in picks)
        ],
    }
    return preview, todo


def preview(conn: sqlite3.Connection, key: dict) -> dict:
    return _plan(conn, key)[0]


def apply(conn: sqlite3.Connection, key: dict, token: str, series_ok: bool, order_ok: bool) -> dict:
    if not (series_ok and order_ok):
        raise PyqError("Confirm both the booklet series and the question order first.")
    now = datetime.now(UTC).isoformat()
    with transaction(conn):
        shown, todo = _plan(conn, key)
        if shown["token"] != token:
            raise KeyConflict("A question or the key changed after this preview. Preview it again.")
        record = _record(conn, key["year"], key["paper"]) or {
            **{k: key[k] for k in ("series", "url", "sha256")},
            "answers": {},
        }
        for q, letter in todo:
            conn.execute(
                "update pyq set answer=?, answer_source='owner-verified', updated_at=? where id=?",
                (letter, now, q["id"]),
            )
            retire_practice_review(conn, q["id"])
            record["answers"][q["id"]] = letter
        record["applied_at"] = now
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (f"{KEY_PREFIX}{key['year']}:{key['paper']}", json.dumps(record, sort_keys=True)),
        )
    return {"changed": len(todo)}


def applied(conn: sqlite3.Connection) -> list[dict]:
    out = []
    for row in conn.execute(
        "select key,value_json from setting where key glob ? order by key", (KEY_PREFIX + "*",)
    ):
        _, year, paper = row["key"].split(":")
        r = json.loads(row["value_json"])
        out.append({"year": int(year), "paper": paper, "answers": len(r["answers"]),
                    **{k: r[k] for k in ("series", "url", "sha256", "applied_at")}})  # fmt: skip
    return out


def remove(conn: sqlite3.Connection, year: int, paper: str) -> dict:
    """Take back only answers that this key set and that still equal it."""
    now = datetime.now(UTC).isoformat()
    changed = 0
    with transaction(conn):
        record = _record(conn, year, paper)
        if record is None:
            raise PyqError("No key is applied to this paper.")
        for qid, letter in record["answers"].items():
            done = conn.execute(
                "update pyq set answer=null, answer_source='none', updated_at=? "
                "where id=? and answer=? and answer_source='owner-verified'",
                (now, qid, letter),
            ).rowcount
            if done:
                retire_practice_review(conn, qid)
                changed += 1
        conn.execute("delete from setting where key=?", (f"{KEY_PREFIX}{year}:{paper}",))
    return {"changed": changed}
