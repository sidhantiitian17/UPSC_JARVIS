"""Review-only bridge from a single GS-I lexical receipt into receipt preview.

The caller supplies independent source-bound metadata pins. This function does
not load a profile, authenticate a capture/owner decision, read archive files,
or generate microthemes. The returned manifest can be inspected using the
existing receipt preview only. It must never be used as AdaptedHistory.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal, NamedTuple

from .contracts import check_id

_SCHEMA = "split-catalogue-v6.1-english-private-retrieval-v1"
_SHA = re.compile(r"[0-9a-f]{64}")
_MAX_RECEIPT_BYTES = 4 * 1024 * 1024
_STATUS = {"question_query_unprocessed", "no_candidate_in_native_search", "uncertain_candidates"}


def _sha(value: object) -> str:
    if not isinstance(value, str) or not _SHA.fullmatch(value):
        raise ValueError("exact SHA required")
    return value


def _id(value: str) -> str:
    check_id(value, "review metadata identifier")
    return value


def _json(value: object) -> bytes:
    return json.dumps(
        value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def _digest(value: object) -> str:
    return hashlib.sha256(_json(value)).hexdigest()


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate receipt key")
        result[key] = value
    return result


@dataclass(frozen=True, slots=True)
class QuestionPin:
    revision_id: str
    text_sha256: str
    source_sha256: str
    page: int


@dataclass(frozen=True, slots=True)
class ParagraphPin:
    source_sha256: str
    page: int
    anchor_sha256: str


ReviewStatus = Literal["question_query_unprocessed", "no_candidate_in_native_search", "uncertain_candidates"]


class ReviewCoverage(NamedTuple):
    """Counts within one source-bound edition/year receipt, not accuracy."""
    expected_questions: int
    searched: int
    with_candidates: int
    no_native_hit: int
    query_unprocessed: int


@dataclass(frozen=True, slots=True)
class ReviewBridge:
    manifest: bytes
    receipt_sha256: str
    question_index_sha256: str
    book_index_sha256: str
    # (question locator, paragraph locator, raw receipt rank) references, never labels.
    candidate_edges: tuple[tuple[str, str, int], ...]
    # Complete question-level metadata projection, outside the receipt manifest.
    # It is review-only even when all slots were searched.
    question_statuses: tuple[tuple[str, ReviewStatus], ...]
    forecast_eligible: Literal[False] = False

    @property
    def coverage_counts(self) -> ReviewCoverage:
        statuses = tuple(status for _, status in self.question_statuses)
        hits = statuses.count("uncertain_candidates")
        no_hit = statuses.count("no_candidate_in_native_search")
        return ReviewCoverage(len(statuses), hits + no_hit, hits, no_hit,
                              statuses.count("question_query_unprocessed"))


def anchor_metadata_sha256(anchor: dict) -> str:
    """Digest of the exact canonical anchor from the independent book index."""
    return _digest(anchor)


def review_bridge(
    receipt: bytes, *, expected_receipt_sha256: str, question_index_sha256: str,
    book_index_sha256: str, question_pins: Mapping[str, QuestionPin],
    paragraph_pins: Mapping[str, ParagraphPin],
) -> ReviewBridge:
    """Create one bounded metadata-only review manifest; never create evidence.

    A matching SHA proves only byte identity with the supplied local pin, not
    the independence or authenticity of that pin. The import verifier and
    forecast preview retain their existing authority requirements.
    """
    receipt_sha = _sha(expected_receipt_sha256)
    qindex, bindex = _sha(question_index_sha256), _sha(book_index_sha256)
    if (
        type(receipt) is not bytes or not 0 < len(receipt) <= _MAX_RECEIPT_BYTES
        or hashlib.sha256(receipt).hexdigest() != receipt_sha
    ):
        raise ValueError("receipt bytes differ")
    try:
        data = json.loads(receipt, object_pairs_hook=_unique)
        if (
            data["schema"] != _SCHEMA or data["private_review_only"] is not True
            or type(data["owner_reviewed"]) is not int or data["owner_reviewed"] != 0
            or type(data["owner_verified"]) is not int or data["owner_verified"] != 0
            or data["pins"]["pyq"] != qindex or data["pins"]["book"] != bindex
        ):
            raise ValueError("untrusted receipt shape or pins")
        year = data["year"]
        if type(year) is not int or not 2016 <= year <= 2023:
            raise ValueError("unexpected GS-I review year")
        edition = _id(data["book_receipt"]["book_id"])
        paper_sha = _sha(data["source_pdf_sha256"])
        rows = data["questions"]
        if type(rows) is not list or len(rows) != 100:
            raise ValueError("incomplete review roster")
        items: dict[str, dict] = {}
        edges = []
        question_statuses = []
        seen = set()
        for row in rows:
            number = row["question"]
            if type(number) is not int or not 1 <= number <= 100 or number in seen:
                raise ValueError("duplicate or out-of-range question")
            seen.add(number)
            qid = _id(row["question_id"])
            if (
                qid != f"UPSC-CSE-PRELIMS-{year}-GS1-EN-{number:03d}"
                or row["year"] != year or row["language"] != "en"
                or row["owner_reviewed"] is not False or row["owner_verified"] is not False
            ):
                raise ValueError("not a review-only English GS-I question")
            qpin = QuestionPin(
                _id(row["question_version_id"]), _sha(row["question_text_sha256"]),
                _sha(row["source_pdf_sha256"]), row["source_pdf_page"],
            )
            if (
                qpin != question_pins.get(qid) or qpin.source_sha256 != paper_sha
                or type(qpin.page) is not int or qpin.page < 1
            ):
                raise ValueError("question revision/source locator differs from independent pin")
            qloc = "q-" + _digest([qid, qpin.revision_id, qpin.text_sha256, paper_sha, qpin.page])
            items[qloc] = {
                "id": qloc, "kind": "pyq", "archive_ref": "paper-" + paper_sha,
                "sha256": paper_sha, "locator_id": qloc, "pages": [qpin.page], "microthemes": [],
            }
            matches = row["matches"]
            status = row["status"]
            if (
                status not in _STATUS or type(matches) is not list or len(matches) > 4
                or bool(matches) != (status == "uncertain_candidates")
                or ("footer-artifact-flagged" in row["slot_status"] and bool(matches))
            ):
                raise ValueError("inconsistent review candidate state")
            question_statuses.append((qloc, status))
            used = set()
            for rank, match in enumerate(matches, 1):
                if (
                    type(match["rank"]) is not int or match["rank"] != rank
                    or match["classification"] != "uncertain_candidate"
                    or match["microtheme_id"] is not None
                ):
                    raise ValueError("not an unreviewed lexical candidate")
                pid = _sha(match["paragraph_id"])
                if pid in used:
                    raise ValueError("duplicate paragraph for question")
                used.add(pid)
                p = match["paragraph"]
                if p["book_id"] != edition:
                    raise ValueError("cross-edition anchor")
                ppin = ParagraphPin(_sha(p["pdf_sha256"]), p["page"], anchor_metadata_sha256(p))
                if ppin != paragraph_pins.get(pid) or type(ppin.page) is not int or ppin.page < 1:
                    raise ValueError("anchor pin differs")
                ploc = "a-" + _digest([edition, pid, ppin.source_sha256, ppin.page, ppin.anchor_sha256])
                items[ploc] = {
                    "id": ploc, "kind": "ncert",
                    "archive_ref": "book-" + _digest([edition, ppin.source_sha256]),
                    "sha256": ppin.source_sha256, "locator_id": ploc, "pages": [ppin.page],
                    "edition": edition, "microthemes": [],
                }
                edges.append((qloc, ploc, rank))
    except (KeyError, TypeError, AttributeError, RecursionError) as exc:
        raise ValueError("invalid review receipt") from exc
    manifest = _json({"schema": 1, "scope": "prelims:gs1", "items": [items[k] for k in sorted(items)]})
    return ReviewBridge(manifest, receipt_sha, qindex, bindex, tuple(sorted(edges)),
                        tuple(sorted(question_statuses)))
