"""Private native-text Mains audit, separate from the question bank and tagging importer.

Only a historical catalogue pin is checked; that is edition matching, not origin
authentication. Nothing is downloaded, written or automatically verified.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import stat
from pathlib import Path

import pdfplumber

from pyq.extract import _page_text
from pyq.parse_mains import segment

MAX_PDF_BYTES = 64 << 20
MAX_PAGES = 120
MIN_PAGE_CHARS = 30
MAX_PAGE_CHARS = 200_000
CATALOGUE = (
    Path(__file__).resolve().parents[4]
    / "apps/sidecar/src/jarvis/mains/archive_association_catalogue.json"
)
# Matches the pin independently enforced by the existing sidecar archive association.
CATALOGUE_SHA256 = "ac08bfdf96aa7406b46b545f77c51f3aa72fb8dc8bdd5bc63fabf9c90b5a385d"
FIXED = frozenset({"essay", "gs-1", "gs-2", "gs-3", "gs-4"})
OPTIONAL = frozenset({"optional-1", "optional-2"})


def paper_pin(rows: list, key: tuple[int, str, str]) -> str | None:
    """Only one exact slot/choice with an unambiguous historical digest."""
    if type(key[0]) is not int or not 2016 <= key[0] <= 2026:
        return None
    if not isinstance(rows, list) or len(rows) > 2048:
        return None
    if any(not isinstance(row, list) or len(row) != 4 for row in rows):
        return None
    matches = [row[3] for row in rows if tuple(row[:3]) == key and type(row[0]) is int]
    if len(matches) != 1 or not isinstance(matches[0], str):
        return None
    return matches[0] if re.fullmatch(r"[a-f0-9]{64}", matches[0]) else None


def _audit_pdf(raw: bytes, key: tuple[int, str, str], catalogue: list) -> dict:
    """Return aggregate metadata only; never parsed prompt text or scorable records."""
    year, slot, choice = key
    report = {
        "year": year, "slot": slot, "choice": choice,
        "status": "unprocessed", "reason": "historical-edition-not-matched",
        "historical_edition_match": False, "page_count": None,
        "native_length_pass_pages": None, "unread_pages": [],
        "observed_numbered": None, "observed_internal_gaps": [],
        "candidate_count": 0, "expected_question_count": None,
        "verified_count": 0, "owner_review_required": True,
    }
    pin = paper_pin(catalogue, key)
    if (
        pin is None or not raw or len(raw) > MAX_PDF_BYTES
        or not raw.startswith(b"%PDF-") or hashlib.sha256(raw).hexdigest() != pin
    ):
        # Unsupported slots are a feature limitation, independent of pin availability.
        if slot in {"language-a", "english-b"}:
            report.update(status="unsupported", reason="qualifying-format-not-supported")
        return report
    report["historical_edition_match"] = True
    if not ((slot in FIXED and not choice) or (slot in OPTIONAL and choice == "Sociology")):
        report.update(status="unsupported", reason="paper-format-not-supported")
        return report
    try:
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            report["page_count"] = len(pdf.pages)
            if not 0 < len(pdf.pages) <= MAX_PAGES:
                report["reason"] = "page-count-out-of-bounds"
                return report
            pages = []
            for number, page in enumerate(pdf.pages, 1):
                native = _page_text(page)
                if not MIN_PAGE_CHARS <= len(native.strip()) <= MAX_PAGE_CHARS:
                    report["unread_pages"].append(number)
                else:
                    pages.append((number, native))
            report["native_length_pass_pages"] = len(pages)
    except Exception:  # noqa: BLE001 - third-party decoding failures must not expose source text
        # Do not include parser error text, raw content or local filesystem paths.
        report["reason"] = "native-extraction-failed"
        return report
    if report["unread_pages"]:
        report["reason"] = "unread-native-pages"
        return report
    try:
        found = segment.segment(pages)
        ids = [item.number for item in found]
        gaps = segment.missing_numbers(found)
        count = len(segment.askable(found))
    except (ValueError, TypeError, IndexError, StopIteration):
        report["reason"] = "segmentation-failed"
        return report
    report["observed_numbered"] = len(ids)
    report["observed_internal_gaps"] = gaps
    if not ids or len(ids) != len(set(ids)) or gaps or count == 0:
        report["reason"] = "incomplete-observed-numbering"
        return report
    # The parser is heuristic. No observed trailing number can prove the expected
    # final slot or all subparts, even if every page contains native text.
    report.update(status="owner-review-required", reason="native-heuristic-only", candidate_count=count)
    return report


def _catalogue() -> list:
    with CATALOGUE.open("rb") as source:
        raw = source.read(200_001)
    if len(raw) > 200_000 or hashlib.sha256(raw).hexdigest() != CATALOGUE_SHA256:
        raise ValueError("Packaged historical metadata unavailable.")
    return json.loads(raw)


def audit_pdf(raw: bytes, key: tuple[int, str, str]) -> dict:
    """Always derive historical edition matching from the packaged pinned catalogue."""
    return _audit_pdf(raw, key, _catalogue())


def _read_local_pdf(path: Path) -> bytes:
    text = os.fspath(path)
    if text.startswith(("//", "\\")) or (os.name != "nt" and "\\" in text) or ".." in path.parts:
        raise ValueError("Choose a regular local PDF.")
    full = path.absolute()
    if os.name == "nt":
        import ctypes

        # Fixed/removable local drive only; mapped network drives and UNC/device paths refused.
        if ctypes.windll.kernel32.GetDriveTypeW(str(full.anchor)) not in (2, 3):
            raise ValueError("Choose a regular local PDF.")
    for component in (full, *full.parents):
        info = component.lstat()
        if stat.S_ISLNK(info.st_mode) or (
            getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
        ):
            raise ValueError("Choose a regular local PDF.")
    before = full.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_size > MAX_PDF_BYTES:
        raise ValueError("Choose a bounded regular local PDF.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(full, flags), "rb") as source:
        actual = os.fstat(source.fileno())
        if not stat.S_ISREG(actual.st_mode) or not os.path.samestat(before, actual):
            raise ValueError("Local PDF changed before reading.")
        return source.read(MAX_PDF_BYTES + 1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("year", type=int)
    parser.add_argument("slot", choices=sorted(FIXED | OPTIONAL | {"language-a", "english-b"}))
    parser.add_argument("--choice", default="")
    args = parser.parse_args()
    try:
        raw = _read_local_pdf(args.pdf)
        summary = audit_pdf(raw, (args.year, args.slot, args.choice))
    except (OSError, ValueError):
        parser.exit(2, "Local PDF or historical metadata unavailable.\n")
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    main()
