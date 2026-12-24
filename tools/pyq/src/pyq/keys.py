"""Offline owner-attested answer-key review. Never promotes answers into scored data."""

from __future__ import annotations

import hashlib
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import urlparse

from pyq.extract import PageText, extract_pdf
from pyq.models import EXPECTED_COUNTS, PaperDoc, make_id

MAX_PDF = 64 * 1024 * 1024
MAX_BINDING = 8192


class KeyError_(Exception):
    pass


_ROW = re.compile(r"([1-9][0-9]{0,2})\s+([A-D])")
_SERIES = re.compile(r"TEST BOOKLET SERIES ([A-D])")
_HEX = re.compile(r"[0-9a-f]{64}")
_PAPERS = {"gs-paper-1": "GENERAL STUDIES PAPER I", "csat": "GENERAL STUDIES PAPER II"}


def _lines(page: PageText) -> list[str]:
    return [" ".join(line.split()).upper() for line in page.text.splitlines() if line.strip()]


def _header(year: int, paper: str) -> list[str]:
    if type(year) is not int or not 1900 <= year <= 2099 or paper not in _PAPERS:
        raise KeyError_("Unknown year or paper.")
    return [f"CIVIL SERVICES PRELIMINARY EXAMINATION {year}", _PAPERS[paper]]


def parse_answer_key(
    pages: list[PageText], *, year: int | None = None, paper: str | None = None, series: str | None = None
) -> dict[int, str]:
    """Strict single-series-per-page review adapter; unknown layouts abstain."""
    if series not in ("A", "B", "C", "D") or year is None or paper is None:
        raise KeyError_("Bound year, paper and selected physical series required.")
    header = _header(year, paper)
    by_series: dict[str, dict[int, str]] = {}
    for page in pages:
        lines = _lines(page)
        if len(lines) < 6 or lines[:3] != [*header, "FINAL ANSWER KEY"] or lines[4] != "Q.NO. ANSWER":
            raise KeyError_("Unrecognized or non-final key layout.")
        series_match = _SERIES.fullmatch(lines[3])
        if not series_match:
            raise KeyError_("Missing unambiguous key series.")
        rows = by_series.setdefault(series_match[1], {})
        for line in lines[5:]:
            row = _ROW.fullmatch(line)
            if not row:
                raise KeyError_("Ambiguous, deleted or malformed key row.")
            number, answer = int(row[1]), row[2].lower()
            if number in rows:
                raise KeyError_("Duplicate question within key series.")
            rows[number] = answer
    expected = set(range(1, EXPECTED_COUNTS[("prelims", paper)] + 1))
    if not by_series or any(set(rows) != expected for rows in by_series.values()) or series not in by_series:
        raise KeyError_("Incomplete or unexpected series question numbers.")
    return by_series[series].copy()


def _official_pdf(url) -> bool:
    if not isinstance(url, str):
        return False
    try:
        p = urlparse(url)
        return (
            p.scheme == "https"
            and p.netloc in ("upsc.gov.in", "www.upsc.gov.in")
            and p.path.lower().endswith(".pdf")
            and not p.params
            and not p.query
            and not p.fragment
            and not any(char.isspace() or ord(char) < 32 for char in url)
        )
    except ValueError:
        return False


def _strict_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate")
        result[key] = value
    return result


def _binding(raw: str) -> dict:
    if len(raw.encode("utf-8")) > MAX_BINDING:
        raise KeyError_("Binding too large.")
    try:
        b = json.loads(raw, object_pairs_hook=_strict_pairs)
        required = {
            "schema_version",
            "exam",
            "phase",
            "year",
            "paper",
            "series",
            "key_status",
            "booklet_sha256",
            "key_sha256",
            "question_roster_sha256",
            "booklet_url",
            "key_url",
            "owner_confirmed",
        }
        if (
            not isinstance(b, dict)
            or set(b) != required
            or type(b["schema_version"]) is not int
            or b["schema_version"] != 1
            or b["exam"] != "cse"
            or b["phase"] != "prelims"
            or b["key_status"] != "final"
            or b["owner_confirmed"] is not True
            or b["series"] not in ("A", "B", "C", "D")
            or not all(
                isinstance(b[k], str) and _HEX.fullmatch(b[k])
                for k in ("booklet_sha256", "key_sha256", "question_roster_sha256")
            )
            or not all(_official_pdf(b[k]) for k in ("booklet_url", "key_url"))
        ):
            raise ValueError
        _header(b["year"], b["paper"])
        return b
    except (ValueError, TypeError, KeyError, RecursionError):
        raise KeyError_("Invalid final-key source binding.") from None


def _snapshot(path: Path, expected: str, dest: Path) -> list[PageText]:
    try:
        with path.open("rb") as file:
            data = file.read(MAX_PDF + 1)
        if (
            len(data) > MAX_PDF
            or not data.startswith(b"%PDF-")
            or hashlib.sha256(data).hexdigest() != expected
        ):
            raise ValueError
        # Parse exact hashed bytes, not a second open of an editable owner path.
        dest.write_bytes(data)
        return extract_pdf(dest)
    except Exception:  # noqa: BLE001 - PDF parser boundary, fail closed without leaking content
        raise KeyError_("Local PDF could not be verified or parsed.") from None


def question_roster_sha256(doc: PaperDoc) -> str:
    """Bind exact ordered parsed questions, not their unproved correspondence to PDF text."""
    values = []
    for q in doc.questions:
        if (
            type(q.number) is not int
            or not isinstance(q.stem, str)
            or not q.stem.strip()
            or not isinstance(q.options, dict)
            or set(q.options) != {"a", "b", "c", "d"}
            or any(not isinstance(v, str) or not v.strip() for v in q.options.values())
            or type(q.page) is not int
            or q.page < 1
            or q.id != make_id(q.phase, q.year, q.paper, q.number)
        ):
            raise KeyError_("Parsed question stem, options or locator incomplete.")
        values.append(
            {
                "id": q.id,
                "number": q.number,
                "year": q.year,
                "paper": q.paper,
                "phase": q.phase,
                "page": q.page,
                "stem": q.stem,
                "options": q.options,
            }
        )
    return hashlib.sha256(
        json.dumps(values, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()
    ).hexdigest()


def review_key_binding(doc: PaperDoc, booklet: Path, key: Path, binding_json: str) -> dict:
    b = _binding(binding_json)
    if any(doc.meta.get(k) != b[k] for k in ("exam", "phase", "year", "paper")) or (
        doc.meta.get("source_sha256") != b["booklet_sha256"] or doc.meta.get("source_url") != b["booklet_url"]
    ):
        raise KeyError_("Booklet manifest and parsed document identity differ.")
    expected = set(range(1, EXPECTED_COUNTS[("prelims", b["paper"])] + 1))
    if (
        len(doc.questions) != len(expected)
        or [q.number for q in doc.questions] != sorted(expected)
        or any(
            q.year != b["year"] or q.paper != b["paper"] or q.phase != "prelims" or q.status == "failed"
            for q in doc.questions
        )
    ):
        raise KeyError_("Parsed booklet question identity incomplete.")
    if question_roster_sha256(doc) != b["question_roster_sha256"]:
        raise KeyError_("Parsed question roster differs from reviewed binding.")
    with tempfile.TemporaryDirectory(prefix="pyq-key-review-") as tmp:
        directory = Path(tmp)
        booklet_pages = _snapshot(booklet, b["booklet_sha256"], directory / "booklet.pdf")
        header = [*_header(b["year"], b["paper"]), f"TEST BOOKLET SERIES {b['series']}"]
        if (
            not booklet_pages
            or _lines(booklet_pages[0])[:3] != header
            or any(
                (match := _SERIES.fullmatch(line)) and match[1] != b["series"]
                for page in booklet_pages
                for line in _lines(page)
            )
        ):
            raise KeyError_("Physical booklet year, paper or series unverified.")
        # A header-only artifact cannot even support a review candidate. This
        # is only a structural sanity check, NOT per-page text/order proof.
        numbered = [
            int(match[1])
            for page in booklet_pages
            for line in _lines(page)
            if (match := re.match(r"^([1-9][0-9]{0,2})[.)]\s+\S", line))
        ]
        if not expected.issubset(numbered) or any(q.page > len(booklet_pages) for q in doc.questions):
            raise KeyError_("Physical booklet content or page structure incomplete.")
        key_pages = _snapshot(key, b["key_sha256"], directory / "key.pdf")
        answers = parse_answer_key(key_pages, year=b["year"], paper=b["paper"], series=b["series"])
    return {
        "status": "metadata-consistency-only",
        "physical_question_order_verified": False,
        "owner_order_attestation_pending": True,
        "question_roster_sha256": b["question_roster_sha256"],
        "year": b["year"],
        "paper": b["paper"],
        "series": b["series"],
        "answer_rows": len(answers),
        "answers": answers,
        "booklet_sha256": b["booklet_sha256"],
        "key_sha256": b["key_sha256"],
        "key_url": b["key_url"],
        "booklet_url": b["booklet_url"],
    }


def apply_key(doc: PaperDoc, key: dict[int, str], source_url: str) -> int:
    """Legacy host-only application is intentionally unavailable."""
    raise KeyError_("Host-only answer promotion disabled; use offline source-binding review.")
