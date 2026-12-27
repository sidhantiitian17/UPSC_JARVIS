"""Private, source-bound candidate review for already-authorized Prelims PDFs.

This is deliberately not a bundled-data generator or a verifier. Match the exact
catalogued bytes, preserve extracted regions and printed question/option order,
and leave any remaining interpretation to the owner looking at the original PDF.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import stat
import subprocess
from collections import Counter, defaultdict
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.parse import urlsplit

import pdfplumber
from PIL import Image, ImageOps

from pyq.extract import OCR_BORDER, OCR_DPI, OCR_SCALE, ExtractError, _is_two_column, find_tesseract
from pyq.manifest import SourceRecord, load_manifest
from pyq.models import EXPECTED_COUNTS
from pyq.ocr_layout import find_gutter, is_english_page, tsv_to_text

_MANIFEST = Path(__file__).resolve().parents[4] / "datasets" / "pyq" / "manifest.jsonl"
_BYTE_LIMIT = 64 * 1024 * 1024
_PAGE_LIMIT = 160
_TEXT_LIMIT = 2_000_000
_PAGE_PIXELS = 24_000_000
_OCR_DEADLINE_SECONDS = 300
_OCR_REGION_SECONDS = 25
_OCR_MIN_RENDER_DPI = 180
_OCR_TSV_LIMIT = 4_000_000
_YEAR_RANGE = range(2016, 2027)
_QUESTION = re.compile(r"^(?:[Qq]\.?\s*)?([0-9०-९]{1,3})[.)।]\s+(\S.*)$")
_OPTION = re.compile(r"^\(\s*([a-dA-Dकखगघ])\s*\)\s*(.*)$")
_INLINE = re.compile(r"(?<=\s)(?=\(\s*[a-dA-Dकखगघ]\s*\)\s+)")
_OPTION_LETTER = str.maketrans("कखगघ", "abcd")
_FOOTER = re.compile(r"^(?:\(?\d+-[A-D]\)?|Page \d+(?: of \d+)?)$", re.IGNORECASE)
_CONTEXT = re.compile(r"^(?:Passage\b|Directions?\b|Read the following\b|गद्यांश|निर्देश)", re.IGNORECASE)
_NUMBERED_LIST = re.compile(r"\b(?:following (?:statements|pairs|items))\b|निम्नलिखित", re.IGNORECASE)


@dataclass(frozen=True)
class _Unread:
    """An OCR region with no usable text, never a negative coverage finding."""

    reason: str


Region = tuple[int, int, str | _Unread]


class LocalBookletError(ValueError):
    """The requested local review could not be safely prepared."""


def _load_booklet_pin(year: int, paper: str) -> SourceRecord:
    try:
        matches = [
            r
            for r in load_manifest(_MANIFEST)
            if (r.exam, r.phase, r.year, r.paper, r.lang) == ("cse", "prelims", year, paper, "en")
            and r.status in {"downloaded", "unchanged"}
        ]
    except (OSError, TypeError, ValueError) as exc:
        raise LocalBookletError("The repo's official booklet manifest could not be read.") from exc
    if len(matches) != 1:
        raise LocalBookletError("No single source pin exists for the selected paper.")
    return matches[0]


def _valid_pin(record: SourceRecord, year: int, paper: str) -> bool:
    try:
        url = urlsplit(record.url)
    except ValueError:
        return False
    return (
        (record.exam, record.phase, record.year, record.paper, record.lang)
        == ("cse", "prelims", year, paper, "en")
        and record.status in {"downloaded", "unchanged"}
        and url.scheme == "https"
        and url.netloc in {"upsc.gov.in", "www.upsc.gov.in"}
        and url.path.startswith(("/sites/default/files/", "/uploads/"))
        and url.path.lower().endswith(".pdf")
        and not url.query
        and not url.fragment
        and re.fullmatch("[0-9a-f]{64}", record.sha256 or "") is not None
        and type(record.bytes) is int
        and 0 < record.bytes <= _BYTE_LIMIT
    )


def _read_pdf(pdf: Path, record: SourceRecord) -> bytes:
    try:
        before = pdf.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_size > _BYTE_LIMIT:
            raise LocalBookletError("Source must be a bounded regular PDF, not a symlink.")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        flags |= getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(pdf, flags), "rb") as stream:
            opened = os.fstat(stream.fileno())
            if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(before, opened):
                raise LocalBookletError("Source changed while opening it.")
            data = stream.read(_BYTE_LIMIT + 1)
    except OSError as exc:
        raise LocalBookletError("Could not open the selected local PDF.") from exc
    if not data.startswith(b"%PDF-") or len(data) > _BYTE_LIMIT:
        raise LocalBookletError("Source must be a bounded PDF.")
    if len(data) != record.bytes or hashlib.sha256(data).hexdigest() != record.sha256:
        raise LocalBookletError("PDF digest or size does not match the selected source pin.")
    return data


def _confirm_gutter(image: Image.Image) -> int | None:
    """Cut within a clean ink-free strip, not at the coarse gutter's edge.

    A faint question mark or a margin number can look empty in an averaged
    projection. Count dark ink in the central strip before cutting; a noisy
    or crossed seam is left unprocessed rather than clipping text.
    """
    lo, hi = int(image.width * 0.35), int(image.width * 0.65)
    strip = image.crop((lo, 0, hi, image.height)).convert("L")
    ink = strip.point([255 if value < 180 else 0 for value in range(256)])
    projection, _ = ink.getprojection()
    best = (0, 0)
    start = 0
    for end, value in enumerate((*projection, 255)):
        if value:
            if end - start > best[1] - best[0]:
                best = (start, end)
            start = end + 1
    if best[1] - best[0] < max(3, round(image.width * 0.015)):
        return None
    return lo + (best[0] + best[1]) // 2


def _ocr_parts(page, exe: str, language: str, deadline: float) -> list[str | _Unread]:
    """OCR gutter-cut regions in reading order, preserving failures as barriers."""
    if monotonic() >= deadline:
        return [_Unread("ocr_budget_exhausted")]
    # Keep normal scans at the established DPI, but for oversized physical
    # page canvases choose the highest bounded DPI, not a larger pixel budget.
    # Round each raster stage upwards to budget before allocating the image.
    try:
        width, height = float(page.width), float(page.height)
        if not all(math.isfinite(v) and v > 0 for v in (width, height)):
            return [_Unread("ocr_page_geometry")]
        dpi = None
        for candidate in range(OCR_DPI, _OCR_MIN_RENDER_DPI - 1, -1):
            raw_w, raw_h = (math.ceil(v * candidate / 72) for v in (width, height))
            w, h = (math.ceil(v * OCR_SCALE) + 2 * OCR_BORDER for v in (raw_w, raw_h))
            if raw_w * raw_h <= _PAGE_PIXELS and w * h <= _PAGE_PIXELS:
                dpi = candidate
                break
    except (TypeError, ValueError, OverflowError):
        return [_Unread("ocr_page_geometry")]
    if dpi is None:
        return [_Unread("ocr_page_geometry")]
    try:
        image = page.to_image(resolution=dpi).original
        if min(image.size) <= 0 or image.width * image.height > _PAGE_PIXELS:
            return [_Unread("ocr_page_geometry")]
        proposed = find_gutter(image)
        cut = _confirm_gutter(image) if proposed is not None else None
        if proposed is not None and cut is None:
            return [_Unread("ocr_gutter_ambiguous")]
        parts = (
            [image]
            if cut is None
            else [
                image.crop((0, 0, cut, image.height)),
                image.crop((cut, 0, image.width, image.height)),
            ]
        )
    except (OSError, RuntimeError, ValueError):
        return [_Unread("ocr_render_failed")]

    texts: list[str | _Unread] = []
    with TemporaryDirectory(prefix="pyq-ocr-") as tmp:
        png = Path(tmp) / "region.png"
        for part in parts:
            if monotonic() >= deadline:
                texts.append(_Unread("ocr_budget_exhausted"))
                continue
            size = (round(part.width * OCR_SCALE), round(part.height * OCR_SCALE))
            if min(size) <= 0 or (size[0] + 2 * OCR_BORDER) * (size[1] + 2 * OCR_BORDER) > _PAGE_PIXELS:
                texts.append(_Unread("ocr_page_geometry"))
                continue
            try:
                upscaled = part.resize(size, Image.Resampling.LANCZOS)
                ImageOps.expand(upscaled, border=OCR_BORDER, fill="white").save(png)
                remaining = deadline - monotonic()
                if remaining <= 0:
                    texts.append(_Unread("ocr_budget_exhausted"))
                    continue
                proc = subprocess.run(
                    [
                        exe, str(png), "stdout", "-l", language, "--psm", "6",
                        "--dpi", str(round(dpi * OCR_SCALE)), "tsv",
                    ],
                    capture_output=True,
                    timeout=min(_OCR_REGION_SECONDS, remaining),
                    encoding="utf-8",
                    env={**os.environ, "OMP_THREAD_LIMIT": "1"},
                    check=False,
                )
                if proc.returncode or len(proc.stdout) > _OCR_TSV_LIMIT:
                    texts.append(_Unread("ocr_region_failed"))
                    continue
                value = tsv_to_text(proc.stdout)
                texts.append(value if value.strip() else _Unread("ocr_no_text"))
            except subprocess.TimeoutExpired:
                texts.append(_Unread("ocr_timeout"))
            except (KeyError, OSError, UnicodeError, ValueError):
                texts.append(_Unread("ocr_region_failed"))
    return texts


def _extract_regions(data: bytes, *, ocr: bool, ocr_language: str = "eng+hin") -> list[Region]:
    try:
        exe = find_tesseract() if ocr else None
    except ExtractError as exc:
        raise LocalBookletError("Local OCR needs an existing Tesseract installation.") from exc
    if exe is not None:
        # Tesseract may return success with one requested language missing.
        try:
            languages = subprocess.run(
                [exe, "--list-langs"], capture_output=True, check=True, text=True, timeout=15
            ).stdout.splitlines()
        except (OSError, UnicodeError, subprocess.SubprocessError) as exc:
            raise LocalBookletError("Could not inspect the local OCR languages.") from exc
        if not set(ocr_language.split("+")) <= {name.strip() for name in languages}:
            required = "English" if ocr_language == "eng" else "English and Hindi"
            raise LocalBookletError(f"Local OCR needs the installed {required} data.")
    regions: list[Region] = []
    total = 0
    deadline = monotonic() + _OCR_DEADLINE_SECONDS
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        if not 1 <= len(pdf.pages) <= _PAGE_LIMIT:
            raise LocalBookletError("PDF page count is outside the local preparation limit.")
        for number, page in enumerate(pdf.pages, 1):
            try:
                if exe is not None:
                    parts = _ocr_parts(page, exe, ocr_language, deadline)
                else:
                    x0, top, x1, bottom = page.bbox
                    mid = (x0 + x1) / 2
                    if _is_two_column(page.extract_words(), mid):
                        parts = [
                            page.crop((x0, top, mid, bottom)).extract_text() or "",
                            page.crop((mid, top, x1, bottom)).extract_text() or "",
                        ]
                    else:
                        parts = [page.extract_text() or ""]
                for column, value in enumerate(parts, 1):
                    if isinstance(value, str):
                        total += len(value)
                        if total > _TEXT_LIMIT:
                            raise LocalBookletError("PDF extraction exceeds the local text limit.")
                    regions.append((number, column, value))
            finally:
                page.close()
    return regions


def _language(text: str) -> str:
    latin = sum(c.isascii() and c.isalpha() for c in text)
    dev = sum("\u0900" <= c <= "\u097f" and c.isalpha() for c in text)
    if dev and latin and min(dev, latin) >= 5 and min(dev, latin) / (dev + latin) >= 0.22:
        return "unresolved"
    if dev >= 2 and dev > latin:
        return "hi"
    if latin and dev <= 2 and is_english_page(text):
        return "en"
    return "unresolved"


@dataclass
class _Candidate:
    number: int
    stem: list[str]
    option_parts: list[tuple[str, list[str]]] = field(default_factory=list)
    source: list[dict] = field(default_factory=list)
    flags: list[str] = field(default_factory=list)
    closed_tail: bool = False
    next_statement: int | None = None
    closing_anchor: dict | None = None

    def cite(self, page: int, column: int) -> None:
        loc = {"page": page, "column": column}
        if not self.source or loc != self.source[-1]:
            self.source.append(loc)

    def reasons(self) -> list[str]:
        reasons = list(self.flags)
        if [label for label, _ in self.option_parts] != list("abcd"):
            reasons.append("option_order_or_count")
        elif any(not " ".join(parts).strip() for _, parts in self.option_parts):
            reasons.append("empty_option")
        return reasons


@dataclass(frozen=True)
class _AnchorEvent:
    """Exact line index after the existing strict cutter resolves list statements."""

    kind: str
    number: int
    page: int
    column: int
    line_index: int
    parent_number: int | None = None


def _cut_candidates(
    regions: list[tuple[int, int, str, str]],
    language: str,
    expected: int,
    *,
    strict_ocr: bool = False,
    anchor_events: list[_AnchorEvent] | None = None,
) -> dict[int, list[_Candidate]]:
    candidates: dict[int, list[_Candidate]] = defaultdict(list)
    current: _Candidate | None = None
    last_printed: int | None = None

    previous_region: tuple[int, int] | None = None

    def finish(anchor: tuple[int, int, int] | None = None) -> None:
        nonlocal current
        if current is not None:
            if strict_ocr:
                if anchor is not None and anchor[0] == current.number + 1 and anchor[0] <= expected:
                    number, page, column = anchor
                    current.closing_anchor = {"number": number, "page": page, "column": column}
                else:
                    current.flags.append("ocr_boundary_unproven")
            candidates[current.number].append(current)
            current = None

    for page, column, text, detected in regions:
        first_content = True
        if strict_ocr and current is not None:
            next_column = previous_region == (page, column - 1) and column == 2
            next_page = previous_region is not None and previous_region[0] + 1 == page and column == 1
            within_window = page - current.source[0]["page"] <= 1
            if not ((next_column or next_page) and within_window) or detected != language:
                finish()
        previous_region = (page, column)
        if detected != language:
            # A known other-language column is not a continuation. An unknown
            # visible region can hide a boundary, so fail any open candidate.
            if detected == "unresolved" and current is not None:
                if current.reasons():
                    current.flags.append("unresolved_region_after_fragment")
                finish()
            continue
        for line_index, raw in enumerate(text.splitlines()):
            line = raw.strip()
            if not line:
                if current and len(current.option_parts) >= 4:
                    current.closed_tail = True
                continue
            if _FOOTER.fullmatch(line) or line.casefold() == "www.upsc.gov.in":
                continue
            if _CONTEXT.match(line):
                # Shared passage material remains in the original region; do
                # not concatenate it onto the previous question's option (d).
                finish()
                continue
            first_in_region, first_content = first_content, False
            match = _QUESTION.fullmatch(line)
            if match:
                number = int(match[1])
                pending_list = (
                    current is not None and not current.option_parts and current.next_statement is not None
                )
                is_unprefixed = not line.lower().startswith("q")
                if pending_list and is_unprefixed and number == current.next_statement:
                    if anchor_events is not None:
                        anchor_events.append(_AnchorEvent("statement", number, page, column, line_index, current.number))
                    current.stem.append(line)
                    current.cite(page, column)
                    current.next_statement = number + 1
                    continue
                ambiguous = pending_list and is_unprefixed and 1 <= number <= 8
                if ambiguous:
                    current.flags.append("ambiguous_numbered_statement")
                finish((number, page, column))
                if not 1 <= number <= expected:
                    last_printed = None
                    continue
                current = _Candidate(
                    number, [match[2]], next_statement=1 if _NUMBERED_LIST.search(match[2]) else None
                )
                if ambiguous:
                    current.flags.append("ambiguous_numbered_statement")
                if last_printed is not None and number < last_printed:
                    current.flags.append("out_of_order_printed_number")
                current.cite(page, column)
                last_printed = number
                if anchor_events is not None:
                    anchor_events.append(_AnchorEvent("outer", number, page, column, line_index))
                continue
            if current is None:
                continue
            # Split inline options only on a line already starting with a
            # printed option marker. Do not scan inline labels in the stem.
            if _OPTION.fullmatch(line):
                for part in _INLINE.split(line):
                    option = _OPTION.fullmatch(part.strip())
                    if option:
                        label, value = option.groups()
                        current.option_parts.append((label.casefold().translate(_OPTION_LETTER), [value]))
                current.cite(page, column)
            elif strict_ocr and len(current.option_parts) >= 4 and (first_in_region or current.closed_tail):
                # Unanchored text beyond the apparent tail might be a heading
                # or unread question, not a continuation of complete option D.
                finish()
            elif not current.closed_tail:
                if current.option_parts:
                    current.option_parts[-1][1].append(line)
                else:
                    current.stem.append(line)
                    if current.next_statement is None and _NUMBERED_LIST.search(line):
                        current.next_statement = 1
                current.cite(page, column)
    finish()
    return candidates


def _slot(number: int, candidates: list[_Candidate], *, strict_ocr: bool = False) -> dict:
    sources = [loc for candidate in candidates for loc in candidate.source]
    unique_sources = list({(loc["page"], loc["column"]): loc for loc in sources}.values())
    problems: list[str] = []
    if not candidates:
        status = "unprocessed" if strict_ocr else "missing"
        problems = ["no_printed_question_anchor"]
    elif len(candidates) > 1:
        status = "failed"
        problems = ["duplicate_printed_number"]
    else:
        problems = candidates[0].reasons()
        status = "failed" if problems else "draft"
    result = {
        "number": number,
        "status": status,
        "reasons": problems,
        "source": unique_sources,
        "stem": "",
        "options": {},
    }
    if status == "draft":
        candidate = candidates[0]
        result["stem"] = "\n".join(candidate.stem)
        result["options"] = {
            letter: " ".join(" ".join(parts).split()) for letter, parts in candidate.option_parts
        }
        if strict_ocr:
            result["closing_anchor"] = candidate.closing_anchor
    return result


def _refuse_nonlocal(path: Path) -> None:
    if str(path).replace("\\", "/").startswith("//") or str(path.resolve()).replace("\\", "/").startswith(
        "//"
    ):
        raise LocalBookletError("Choose an owner-controlled local path, not a network or device path.")


def _check_output(output: Path) -> None:
    _refuse_nonlocal(output)
    if os.path.lexists(output):
        raise LocalBookletError("Review directory already exists; owner edits are untouched.")
    parent = output.parent.resolve()
    if not parent.is_dir():
        raise LocalBookletError("The parent of the private review directory must already exist.")
    if any(os.path.lexists(p / ".git") for p in (parent, *parent.parents)):
        raise LocalBookletError("Choose a private review directory outside any git checkout.")


def _write_review(output: Path, result: dict, *, filename: str = "review.json") -> None:
    # Create a new directory atomically: never clobber an earlier review even
    # if another preparation starts during PDF/OCR processing.
    _check_output(output)
    try:
        output.mkdir(mode=0o700)
    except OSError as exc:
        raise LocalBookletError("Could not reserve a new private review directory.") from exc
    draft = output / ".review.tmp"
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(draft, flags, 0o600), "w", encoding="utf-8", newline="\n") as stream:
            json.dump(result, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        os.replace(draft, output / filename)
    except OSError as exc:
        with suppress(OSError):
            draft.unlink(missing_ok=True)
            output.rmdir()
        raise LocalBookletError("Could not write the private review.") from exc


def prepare_local_booklet(
    pdf: Path,
    output: Path,
    *,
    year: int,
    paper: str,
    authorized: bool,
    ocr: bool = False,
    ocr_language: str = "eng+hin",
) -> dict:
    """Write a private deterministic review; no app database or network use."""
    if authorized is not True:
        raise LocalBookletError("Explicitly authorize processing your local copy first.")
    if type(year) is not int or year not in _YEAR_RANGE or ("prelims", paper) not in EXPECTED_COUNTS:
        raise LocalBookletError("Select a catalogued 2016–2026 Prelims GS-I or CSAT slot.")
    if ocr_language not in {"eng", "eng+hin"} or (not ocr and ocr_language != "eng+hin"):
        raise LocalBookletError("Select a supported local OCR language mode.")
    record = _load_booklet_pin(year, paper)
    if not _valid_pin(record, year, paper):
        raise LocalBookletError("The selected official source pin is invalid for this paper.")
    pdf, output = Path(pdf), Path(output)
    _refuse_nonlocal(pdf)
    _check_output(output)
    data = _read_pdf(pdf, record)
    try:
        extracted = (
            _extract_regions(data, ocr=True, ocr_language=ocr_language)
            if ocr
            else _extract_regions(data, ocr=False)
        )
        regions = []
        region_reports = []
        for page, col, value in extracted:
            raw = "" if isinstance(value, _Unread) else value
            lang = _language(raw)
            reason = None
            if ocr:
                if isinstance(value, _Unread):
                    reason = value.reason
                elif not raw.strip():
                    reason = "ocr_no_text"
                elif lang == "unresolved":
                    reason = "ocr_language_unresolved"
                elif lang == "hi" and ocr_language == "eng":
                    reason = "ocr_language_not_requested"
                if reason is not None:
                    lang = "unresolved"
            regions.append((page, col, raw, lang))
            region = {"page": page, "column": col, "language": lang, "text": raw}
            if ocr:
                region["ocr_status"] = "unprocessed" if reason else "processed"
                if reason:
                    region["reason"] = reason
            region_reports.append(region)
    except LocalBookletError:
        raise
    except Exception as exc:
        raise LocalBookletError("Local PDF extraction failed; no draft was written.") from exc
    expected = EXPECTED_COUNTS[("prelims", paper)]
    languages = {}
    for language in ("en", "hi"):
        language_disabled = ocr and ocr_language == "eng" and language == "hi"
        candidates = {} if language_disabled else _cut_candidates(regions, language, expected, strict_ocr=ocr)
        slots = [_slot(n, candidates.get(n, []), strict_ocr=ocr) for n in range(1, expected + 1)]
        if language_disabled:
            for slot in slots:
                slot["reasons"] = ["ocr_language_not_requested"]
        counts = Counter(slot["status"] for slot in slots)
        absent = "unprocessed" if ocr else "missing"
        languages[language] = {
            "coverage": {
                "expected": expected,
                "draft": counts["draft"],
                "failed": counts["failed"],
                absent: counts[absent],
                "verified": 0,
            },
            "slots": slots,
        }
    method = "pdf_text_layer"
    if ocr:
        method = "local_ocr_eng" if ocr_language == "eng" else "local_ocr_eng_hin"
    result = {
        "schema_version": 2 if ocr else 1,
        "status": "private_ocr_preview_only" if ocr else "private_draft_review_only",
        "source": {
            "year": year,
            "paper": paper,
            "url": record.url,
            "sha256": record.sha256,
            "size": len(data),
            "method": method,
        },
        "diagnostics": {
            "regions": len(regions),
            "nonblank_unresolved": sum(
                bool(raw.strip()) and lang == "unresolved" for _page, _col, raw, lang in regions
            ),
            "blank": sum(not raw.strip() for _page, _col, raw, _lang in regions),
        },
        "regions": region_reports,
        "languages": languages,
    }
    if ocr:
        reasons = Counter(region["reason"] for region in region_reports if "reason" in region)
        unread = sum(reasons.values())
        result["diagnostics"] = {
            "regions": len(region_reports),
            "ocr_processed": len(region_reports) - unread,
            "ocr_unprocessed": unread,
            "reasons": dict(sorted(reasons.items())),
        }
        _write_review(output, result, filename="ocr-preview.json")
    else:
        _write_review(output, result)
    return result
