"""Nominal 2016–26 Prelims coverage from already-supplied metadata only.

This pure diagnostic does not load a corpus, DB, PDF, or reviewer data.
A status label, in-range number, or supplied paper is not source proof.
Do not concatenate EN/HI copies or booklet series as separate exam questions.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass

from pyq.models import EXPECTED_COUNTS

_YEARS = range(2016, 2027)
_PAPERS = ("gs-paper-1", "csat")
_STATUSES = ("draft", "parsed", "failed", "reviewed", "verified", "unprocessed")
_MAX_ROWS_PER_PAPER = 1000
_EXPECTED = {
    (year, paper): EXPECTED_COUNTS[("prelims", paper)]
    for year in _YEARS
    for paper in _PAPERS
}
_COUNT_FIELDS = (
    "nominal",
    "raw_rows",
    "invalid_number_rows",
    "in_range_unique_slots",
    "duplicate_extra_rows",
    "duplicate_slots",
    "conflicting_slots",
    "missing_in_supplied",
    "not_supplied",
)


@dataclass(frozen=True, slots=True)
class ReportedSlot:
    """One reported metadata record, not necessarily a complete question."""

    number: int
    status: str


@dataclass(frozen=True, slots=True)
class PaperMetadata:
    """Use an explicit empty tuple for a supplied paper with no observed rows."""

    year: int
    paper: str
    rows: tuple[ReportedSlot, ...]


def summarize_prelims(papers: tuple[PaperMetadata, ...]) -> dict:
    """Return deterministic nominal-slot accounting, never an accuracy measure.

    Absent paper metadata is distinguished from a supplied empty paper. A duplicate
    slot, even with identical labels, is excluded from singleton status counts;
    conflicting status labels are a subset of duplicate slots. Out-of-range
    numbers are counted only as invalid rows. The nominal count is an expected
    question-number roster, not independently authenticated published totals.
    """
    if type(papers) is not tuple or len(papers) > len(_EXPECTED):
        raise ValueError("Provide a bounded tuple of distinct Prelims paper metadata.")
    supplied: dict[tuple[int, str], tuple[ReportedSlot, ...]] = {}
    for entry in papers:
        if (
            type(entry) is not PaperMetadata
            or type(entry.year) is not int
            or type(entry.paper) is not str
            or (entry.year, entry.paper) not in _EXPECTED
            or type(entry.rows) is not tuple
            or len(entry.rows) > _MAX_ROWS_PER_PAPER
        ):
            raise ValueError("Invalid or oversized Prelims paper metadata.")
        key = (entry.year, entry.paper)
        if key in supplied:
            raise ValueError("Repeated paper metadata: combine only same-identity rows once.")
        for row in entry.rows:
            if type(row) is not ReportedSlot or type(row.number) is not int or (
                type(row.status) is not str or row.status not in _STATUSES
            ):
                raise ValueError("Expected a question-number and known reported status only.")
        supplied[key] = entry.rows

    details = []
    totals = dict.fromkeys(_COUNT_FIELDS, 0)
    total_status: Counter[str] = Counter()
    for (year, paper), nominal in _EXPECTED.items():
        rows = supplied.get((year, paper))
        groups: dict[int, list[str]] = defaultdict(list)
        invalid = 0
        for row in rows or ():
            if 1 <= row.number <= nominal:
                groups[row.number].append(row.status)
            else:
                invalid += 1
        singleton = Counter(group[0] for group in groups.values() if len(group) == 1)
        counts = {
            "nominal": nominal,
            "raw_rows": len(rows or ()),
            "invalid_number_rows": invalid,
            "in_range_unique_slots": len(groups),
            "duplicate_extra_rows": sum(len(group) - 1 for group in groups.values()),
            "duplicate_slots": sum(len(group) > 1 for group in groups.values()),
            "conflicting_slots": sum(len(set(group)) > 1 for group in groups.values()),
            "missing_in_supplied": nominal - len(groups) if rows is not None else 0,
            "not_supplied": nominal if rows is None else 0,
        }
        for name, value in counts.items():
            totals[name] += value
        total_status.update(singleton)
        details.append({
            "year": year,
            "paper": paper,
            "availability": "not_supplied" if rows is None else "supplied" if rows else "supplied_empty",
            **counts,
            "reported_singleton_status": {status: singleton[status] for status in _STATUSES},
        })
    return {
        "scope": "prelims-2016-2026-nominal-metadata-only",
        "papers": details,
        "totals": {
            **totals,
            "reported_singleton_status": {status: total_status[status] for status in _STATUSES},
        },
        "source_proven": None,
        "owner_verified": None,
    }


def summarize_local_slots(year: int, paper: str, slots: list[dict], *, ocr: bool) -> dict:
    """Project a single language's complete draft roster into nominal counts.

    A missing text-layer placeholder represents no row. An OCR slot without
    evidence remains unprocessed. Never transfer stems, options or locators.
    """
    if (
        type(year) is not int or type(paper) is not str or type(ocr) is not bool
        or (year, paper) not in _EXPECTED or type(slots) is not list
        or len(slots) != _EXPECTED[year, paper]
    ):
        raise ValueError("Invalid local Prelims roster.")
    absent = "unprocessed" if ocr else "missing"
    rows = []
    for number, slot in enumerate(slots, start=1):
        if (
            type(slot) is not dict or type(slot.get("number")) is not int or slot["number"] != number
            or type(slot.get("status")) is not str or slot["status"] not in ("draft", "failed", absent)
        ):
            raise ValueError("Invalid local Prelims slot.")
        if slot["status"] != "missing":
            rows.append(ReportedSlot(number, slot["status"]))
    return summarize_prelims((PaperMetadata(year, paper, tuple(rows)),))["totals"]
