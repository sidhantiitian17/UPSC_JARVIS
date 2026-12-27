"""Owner-selected single-block OCR comparison, local and deliberately non-importable.

The owner chooses a rectangle in one exact rendering of the pinned source.
Outside the rectangle remains unprocessed. The OCR candidate is only a
transcription proposal: even structurally valid text can be misrecognized.
No scoring, corpus mutation, cross-rectangle stitching, or confirmation.
"""

from __future__ import annotations

import csv
import hashlib
import io
import math
import os
import re
import subprocess
from collections import Counter, defaultdict
from itertools import pairwise
from pathlib import Path
from statistics import median

import pdfplumber
from PIL import Image

from pyq.extract import OCR_DPI, ExtractError, find_tesseract
from pyq.local_booklet import (
    _OCR_MIN_RENDER_DPI,
    _OCR_REGION_SECONDS,
    _OCR_TSV_LIMIT,
    _PAGE_LIMIT,
    _PAGE_PIXELS,
    _TEXT_LIMIT,
    _YEAR_RANGE,
    LocalBookletError,
    _AnchorEvent,
    _cut_candidates,
    _language,
    _load_booklet_pin,
    _read_pdf,
    _refuse_nonlocal,
    _slot,
    _valid_pin,
)
from pyq.models import EXPECTED_COUNTS
from pyq.ocr_layout import MIN_CONF

_HEADER = [
    "level",
    "page_num",
    "block_num",
    "par_num",
    "line_num",
    "word_num",
    "left",
    "top",
    "width",
    "height",
    "conf",
    "text",
]


def raster_sha256(image: Image.Image) -> str:
    """Digest the exact source render's mode, size and pixel bytes, not a file name."""
    if (
        image.mode not in {"L", "RGB", "RGBA"}
        or min(image.size) <= 0
        or image.width * image.height > _PAGE_PIXELS
    ):
        raise LocalBookletError("Rendered page has unsupported mode or pixel extent.")
    digest = hashlib.sha256()
    digest.update(f"pyq-raster-v1\0{image.mode}\0{image.width}\0{image.height}\0".encode("ascii"))
    # Stream bounded horizontal strips without a second full-size raster allocation.
    for top in range(0, image.height, 128):
        with image.crop((0, top, image.width, min(top + 128, image.height))) as strip:
            digest.update(strip.tobytes())
    return digest.hexdigest()


def _unprocessed(reason: str) -> dict:
    return {"status": "unprocessed", "reason": reason, "verified": False, "lines": [], "drafts": []}


def _lines(tsv: str, size: tuple[int, int]) -> list[dict]:
    """Strict native TSV line IDs with all nonempty word boxes accounted for."""
    if not isinstance(tsv, str) or len(tsv.encode("utf-8")) > _OCR_TSV_LIMIT:
        raise ValueError("tsv_limit")
    reader = csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE)
    if reader.fieldnames != _HEADER:
        raise ValueError("invalid_tsv_header")
    groups = defaultdict(list)
    seen = set()
    chars = 0
    width, height = size
    for row in reader:
        if None in row or any(row[k] is None for k in _HEADER):
            raise ValueError("invalid_tsv_row")
        level = int(row["level"])
        if not 1 <= level <= 5:
            raise ValueError("invalid_tsv_level")
        if level != 5:
            if row["text"].strip():
                raise ValueError("unexpected_nonword_text")
            continue
        word = row["text"].strip()
        if not word or any(c in word for c in "\r\n\t"):
            raise ValueError("unread_word")
        chars += len(word)
        if chars > _TEXT_LIMIT:
            raise ValueError("text_limit")
        page, block, paragraph, line, index = (int(row[k]) for k in _HEADER[1:6])
        x, y, w, h = (int(row[k]) for k in _HEADER[6:10])
        conf = float(row["conf"])
        if (
            page != 1
            or min(block, paragraph, line, index) <= 0
            or not math.isfinite(conf)
            or not MIN_CONF <= conf <= 100
            or min(x, y, w, h) <= 0
            or x + w >= width
            or y + h >= height
        ):
            raise ValueError("uncertain_or_clipped_word")
        key = (block, paragraph, line, index)
        if key in seen:
            raise ValueError("duplicate_word")
        seen.add(key)
        groups[key[:3]].append((index, {"text": word, "bbox": [x, y, x + w, y + h], "confidence": conf}))
    if not groups:
        raise ValueError("empty_word_rows")
    lines = []
    for key, indexed in groups.items():
        ordered = sorted(indexed)
        words = [word for _, word in ordered]
        if [index for index, _ in ordered] != list(range(1, len(words) + 1)):
            raise ValueError("missing_word_index")
        if any(a["bbox"][2] > b["bbox"][0] for a, b in pairwise(words)):
            raise ValueError("overlapping_or_reversed_words")
        x0, y0 = (min(w["bbox"][i] for w in words) for i in (0, 1))
        x1, y1 = (max(w["bbox"][i] for w in words) for i in (2, 3))
        lines.append(
            {
                "native_line": list(key),
                "bbox": [x0, y0, x1, y1],
                "words": words,
                "text": " ".join(w["text"] for w in words),
            }
        )
    lines.sort(key=lambda r: (r["bbox"][1], r["bbox"][0]))
    if any(a["bbox"][3] > b["bbox"][1] for a, b in pairwise(lines)):
        # Different lines occupying the same row may be interleaved columns.
        raise ValueError("overlapping_lines")
    for i, line in enumerate(lines, 1):
        line["line"] = i
    return lines


def review_selected_tsv(tsv: str, *, crop_size: tuple[int, int], expected: int) -> dict:
    """Return strict non-importable comparison evidence from one selected crop."""
    if (
        type(expected) is not int
        or not 1 <= expected <= 100
        or not isinstance(crop_size, tuple)
        or len(crop_size) != 2
        or any(type(v) is not int or v <= 0 for v in crop_size)
        or math.prod(crop_size) > _PAGE_PIXELS
    ):
        return _unprocessed("invalid_geometry")
    try:
        lines = _lines(tsv, crop_size)
    except (ValueError, TypeError, csv.Error, OverflowError) as exc:
        # Never include raw/native OCR content or arbitrary exception messages.
        reason = str(exc)
        return _unprocessed(
            reason
            if reason
            in {
                "tsv_limit",
                "invalid_tsv_header",
                "invalid_tsv_row",
                "invalid_tsv_level",
                "unexpected_nonword_text",
                "unread_word",
                "text_limit",
                "uncertain_or_clipped_word",
                "duplicate_word",
                "empty_word_rows",
                "missing_word_index",
                "overlapping_or_reversed_words",
                "overlapping_lines",
            }
            else "invalid_tsv"
        )
    centres = [(r["bbox"][1] + r["bbox"][3]) / 2 for r in lines]
    gaps = [b - a for a, b in pairwise(centres)]
    pitch = median(gaps) if len(gaps) > 1 else 0
    texts = [lines[0]["text"]]
    line_map = [lines[0]]
    for gap, line in zip(gaps, lines[1:], strict=True):
        if pitch > 0 and gap > pitch * 1.6:
            texts.append("")
            line_map.append(None)
        texts.append(line["text"])
        line_map.append(line)
    text = "\n".join(texts)
    detected = _language(text)
    if detected not in ("en", "hi"):
        return _unprocessed("unresolved_language")
    events: list[_AnchorEvent] = []
    candidates = _cut_candidates(
        [(1, 1, text, detected)],
        detected,
        expected,
        strict_ocr=True,
        anchor_events=events,
    )
    anchors = defaultdict(list)
    inner_margins = defaultdict(list)
    outer = None
    last_outer = None
    for event in events:
        if not 0 <= event.line_index < len(line_map) or line_map[event.line_index] is None:
            return _unprocessed("anchor_not_bound")
        line = line_map[event.line_index]
        if event.kind == "outer":
            if anchors[event.number]:
                return _unprocessed("duplicate_printed_anchor")
            if last_outer is not None and event.number < last_outer:
                return _unprocessed("out_of_order_printed_number")
            anchors[event.number].append(line["line"])
            outer = line
            last_outer = event.number
        elif event.kind == "statement":
            if outer is None or event.parent_number != last_outer:
                return _unprocessed("anchor_not_bound")
            marker = outer["words"][0]["bbox"]
            marker_width = max(3, marker[2] - marker[0])
            margin = line["bbox"][0]
            if margin < outer["bbox"][0] + marker_width:
                return _unprocessed("uncertain_statement_indent")
            if line["native_line"][0] != outer["native_line"][0]:
                return _unprocessed("native_block_boundary")
            inner_margins[last_outer].append(margin)
            if max(inner_margins[last_outer]) - min(inner_margins[last_outer]) > marker_width:
                return _unprocessed("uncertain_statement_indent")
        else:
            return _unprocessed("anchor_not_bound")
    drafts = []
    reasons = Counter()
    for number, rows in sorted(candidates.items()):
        slot = _slot(number, rows, strict_ocr=True)
        if slot["status"] != "draft":
            reasons.update(slot["reasons"])
            continue
        first, last = anchors.get(number), anchors.get(number + 1)
        if not first or not last or first[0] >= last[0] or slot["closing_anchor"]["number"] != number + 1:
            reasons["anchor_not_bound"] += 1
            continue
        if len({line["native_line"][0] for line in lines[first[0] - 1 : last[0]]}) != 1:
            reasons["native_block_boundary"] += 1
            continue
        drafts.append(
            {
                "number": number,
                "start_line": first[0],
                "closing_line": last[0],
                "closing_number": number + 1,
                "stem": slot["stem"],
                "options": slot["options"],
                "status": "owner_comparison_only",
                "verified": False,
            }
        )
    return {
        "status": "owner_comparison_only" if drafts else "unprocessed",
        "verified": False,
        "language": detected,
        "lines": lines,
        "drafts": drafts,
        "abstention_reasons": dict(reasons),
        "coordinate_system": "crop_pixels_top_left",
    }


def _ocr_rect(image: Image.Image, *, dpi: int, ocr_language: str) -> str:
    try:
        exe = find_tesseract()
        langs = subprocess.run(
            [exe, "--list-langs"], capture_output=True, text=True, check=True, timeout=15
        ).stdout.splitlines()
        if not set(ocr_language.split("+")) <= {x.strip() for x in langs}:
            raise LocalBookletError("Selected installed OCR language unavailable.")
        png = io.BytesIO()
        image.save(png, format="PNG")
        proc = subprocess.run(
            [
                exe,
                "stdin",
                "stdout",
                "-l",
                ocr_language,
                "--dpi",
                str(dpi),
                "--psm",
                "6",
                "-c",
                "tessedit_create_tsv=1",
            ],
            input=png.getvalue(),
            capture_output=True,
            timeout=_OCR_REGION_SECONDS,
            env={**os.environ, "OMP_THREAD_LIMIT": "1"},
            check=False,
        )
        if proc.returncode or len(proc.stdout) > _OCR_TSV_LIMIT:
            raise LocalBookletError("Selected OCR region failed.")
        return proc.stdout.decode("utf-8")
    except (ExtractError, OSError, subprocess.SubprocessError, UnicodeError) as exc:
        raise LocalBookletError("Selected local OCR failed; no candidate accepted.") from exc


def preview_selected_block(
    pdf: Path,
    *,
    year: int,
    paper: str,
    page_number: int,
    dpi: int,
    raster_size: tuple[int, int],
    expected_raster_sha256: str,
    bbox: tuple[int, int, int, int],
    source_sha256: str,
    authorized: bool,
    ocr_language: str = "eng+hin",
) -> dict:
    """Private in-memory receipt; owner compares against the entire source page."""
    if authorized is not True:
        raise LocalBookletError("Authorize the local source and selected rectangle explicitly.")
    if (
        type(year) is not int
        or year not in _YEAR_RANGE
        or ("prelims", paper) not in EXPECTED_COUNTS
        or type(page_number) is not int
        or not 1 <= page_number <= _PAGE_LIMIT
        or type(dpi) is not int
        or not _OCR_MIN_RENDER_DPI <= dpi <= OCR_DPI
        or ocr_language not in {"eng", "eng+hin"}
        or not isinstance(raster_size, tuple)
        or len(raster_size) != 2
        or any(type(v) is not int or v <= 0 for v in raster_size)
        or math.prod(raster_size) > _PAGE_PIXELS
        or not isinstance(expected_raster_sha256, str)
        or re.fullmatch("[0-9a-f]{64}", expected_raster_sha256) is None
        or not isinstance(bbox, tuple)
        or len(bbox) != 4
        or any(type(v) is not int for v in bbox)
    ):
        raise LocalBookletError("Select a bounded page, render DPI and integer pixel rectangle.")
    x0, y0, x1, y1 = bbox
    if not (0 <= x0 < x1 <= raster_size[0] and 0 <= y0 < y1 <= raster_size[1]):
        raise LocalBookletError("Selected rectangle outside its rendered page.")
    record = _load_booklet_pin(year, paper)
    if not _valid_pin(record, year, paper) or source_sha256 != record.sha256:
        raise LocalBookletError("Selected source pin changed or invalid.")
    pdf = Path(pdf)
    _refuse_nonlocal(pdf)
    data = _read_pdf(pdf, record)
    with pdfplumber.open(io.BytesIO(data)) as doc:
        if not 1 <= len(doc.pages) <= _PAGE_LIMIT or page_number > len(doc.pages):
            raise LocalBookletError("Selected physical page outside source.")
        page = doc.pages[page_number - 1]
        try:
            dims = tuple(float(v) for v in (page.width, page.height))
            if not all(math.isfinite(v) and v > 0 for v in dims):
                raise LocalBookletError("Unusable source page geometry.")
            predicted = tuple(math.ceil(v * dpi / 72) for v in dims)
            if math.prod(predicted) > _PAGE_PIXELS:
                raise LocalBookletError("Render would exceed pixel limit.")
            image = page.to_image(resolution=dpi).original
            try:
                if tuple(image.size) != raster_size or image.width * image.height > _PAGE_PIXELS:
                    raise LocalBookletError("Rendered dimensions differ from owner selection.")
                actual_raster_digest = raster_sha256(image)
                if actual_raster_digest != expected_raster_sha256:
                    raise LocalBookletError("Rendered pixels differ from owner selection.")
                crop = image.crop(bbox)
                try:
                    tsv = _ocr_rect(crop, dpi=dpi, ocr_language=ocr_language)
                finally:
                    crop.close()
            finally:
                image.close()
        except (OverflowError, ValueError, OSError, RuntimeError) as exc:
            if isinstance(exc, LocalBookletError):
                raise
            raise LocalBookletError("Could not render the selected source.") from exc
        finally:
            page.close()
    review = review_selected_tsv(
        tsv, crop_size=(x1 - x0, y1 - y0), expected=EXPECTED_COUNTS[("prelims", paper)]
    )
    if ocr_language == "eng" and review.get("language") == "hi":
        review = _unprocessed("ocr_language_not_requested")
    return {
        "schema": "private_owner_rectangle_v1",
        "status": "compare_with_entire_original_page",
        "source": {
            "year": year,
            "paper": paper,
            "sha256": record.sha256,
            "size": len(data),
            "page": page_number,
            "render_dpi": dpi,
            "raster_size": list(raster_size),
            "raster_sha256": actual_raster_digest,
            "bbox": list(bbox),
            "coordinate_system": "raster_pixels_top_left",
            "outside_selection": "unprocessed",
            "ocr_language": ocr_language,
        },
        "review": review,
        "verified": False,
    }
