"""Bounded local native-text source eligibility; no OCR or saved owner flag.

The API only permits exact native-source candidates for a whole GS-I question,
after an explicit request to confirm a fresh digest. A renderer must actually
show the original local question and crop before asking for confirmation.
The challenge is source consistency, not proof of human identity or review.
Image-only pages, ambiguous boundaries and unsupported layout stay held.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
import re
import sqlite3
import struct
import unicodedata
import zlib
from typing import Literal

import pypdfium2 as pdfium
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.annotations import AnnotationConflict
from jarvis.library.service import get_document
from jarvis.library.source_proof import _verified_bytes, local_source_path
from jarvis.pyq.ncert_mains_receipt import Hash, MainsEnglishPaperIn, prompt_digest, validate_local_paper

MAX_PDF = 32 * 1024 * 1024
MAX_PAGE_SIDE_PT = 1440
MAX_CHARS = 20_000
RENDER_SCALE = 2
MAX_DISPLAY_PIXELS = 2_000_000
MAX_DISPLAY_BYTES = 2_100_000
_NUMBER = re.compile(r"(?m)^[ \t]*(?:Q\s*\.?\s*)?(\d{1,2})[.)][ \t]*")


class NativeCrop(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    # PDF points, from bottom-left, unrotated zero-origin page.
    left: int = Field(ge=0, le=MAX_PAGE_SIDE_PT)
    bottom: int = Field(ge=0, le=MAX_PAGE_SIDE_PT)
    right: int = Field(ge=1, le=MAX_PAGE_SIDE_PT)
    top: int = Field(ge=1, le=MAX_PAGE_SIDE_PT)


class NativeSourceIn(MainsEnglishPaperIn):
    # Last question has no following printed boundary; do not guess.
    question_number: int = Field(ge=1, le=19)
    subpart: None
    crop: NativeCrop
    transcription_sha256: Hash


class NativeConfirmIn(NativeSourceIn):
    expected_digest: Hash
    confirmed: bool


class NativeCropDisplayIn(NativeSourceIn):
    expected_digest: Hash


class NativeCropDisplayOut(BaseModel):
    challenge_digest: Hash
    crop_raster_sha256: Hash
    content_type: Literal["image/png"] = "image/png"
    width: int = Field(ge=1, le=MAX_PAGE_SIDE_PT * RENDER_SCALE)
    height: int = Field(ge=1, le=MAX_PAGE_SIDE_PT * RENDER_SCALE)
    png_sha256: Hash
    png_base64: str = Field(max_length=2_800_000)
    eligible_for_candidate_preview: Literal[False] = False


class NativePreflightOut(BaseModel):
    status: Literal["confirmation-required"] = "confirmation-required"
    proof: Literal["native-exact-whole-question"] = "native-exact-whole-question"
    challenge_digest: Hash
    crop_raster_sha256: Hash
    native_transcription_sha256: Hash
    eligible_for_candidate_preview: Literal[False] = False
    owner_verified: Literal[False] = False
    owner_reviewed: Literal[False] = False
    importable: Literal[False] = False


class NativeConfirmedOut(BaseModel):
    status: Literal["native-source-eligible"] = "native-source-eligible"
    proof: Literal["native-exact-whole-question"] = "native-exact-whole-question"
    challenge_digest: Hash
    crop_raster_sha256: Hash
    native_transcription_sha256: Hash
    eligible_for_candidate_preview: Literal[True] = True
    owner_verified: Literal[False] = False
    owner_reviewed: Literal[False] = False
    importable: Literal[False] = False


def _reject() -> None:
    raise AnnotationConflict("Native local English source identity, crop or confirmation cannot be proved.")


def _flat(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).split())


def exact_native_question(
    page: str, crop: str, number: int, prompt: str, limit: int | None, marks: int
) -> bool:
    """Require unique printed number, next question marker, and exact body/limits/marks.

    Intentionally accepts only an explicit, narrow printed layout. More complex
    punctuation, bilingual ordering, continuation, subparts or footer text
    must not be stripped or inferred.
    """
    if (
        not 1 <= number <= 19
        or limit not in (150, 250)
        or marks not in (10, 15)
        or not page
        or not crop
        or not prompt
        or len(page) > MAX_CHARS
        or len(crop) > MAX_CHARS
        or re.search(r"[\ufffd\u0900-\u097f]", crop)
    ):
        return False
    markers = list(_NUMBER.finditer(page))
    matching = [i for i, m in enumerate(markers) if int(m.group(1)) == number]
    if len(matching) != 1:
        return False
    i = matching[0]
    if (
        i + 1 >= len(markers)
        or int(markers[i + 1].group(1)) != number + 1
        or sum(int(m.group(1)) == number + 1 for m in markers) != 1
    ):
        return False
    # Require a separated number and an English opening on the same line.
    # Bare markers, decimals and explicit subparts cannot establish a whole question.
    for marker in markers[i : i + 2]:
        if not marker.group().endswith((" ", "\t")):
            return False
        opening = page[marker.end() :].split("\n", 1)[0]
        if not re.match(r"[A-Za-z]{2,}\b", opening) or not re.search(r"[ \t]+[A-Za-z]+", opening):
            return False
    if re.search(r"(?i)\(\s*(?:[a-z]|[ivx]+|[0-9]+)\s*\)|(?:^|[\s:;])[a-z]\)", prompt):
        return False
    segment = page[markers[i].start() : markers[i + 1].start()]
    body = page[markers[i].end() : markers[i + 1].start()]
    expected = f"{_flat(prompt)} (Answer in {limit} words) {marks}"
    return _flat(body) == expected and _flat(crop) == _flat(segment)


def _png_gray(w: int, h: int, rows: list[bytes]) -> bytes:
    # Use only stdlib and an exact filter-zero grayscale encoding. No source
    # image path, file write, image processing or external dependency.
    if w * h > MAX_DISPLAY_PIXELS or len(rows) != h or any(len(row) != w for row in rows):
        _reject()

    def chunk(kind: bytes, value: bytes) -> bytes:
        return struct.pack(">I", len(value)) + kind + value + struct.pack(">I", zlib.crc32(kind + value))

    body = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + row for row in rows)))
        + chunk(b"IEND", b"")
    )
    if len(body) > MAX_DISPLAY_BYTES:
        _reject()
    return body


def _source_proof(
    data: bytes, body: NativeSourceIn, prompt: str, limit: int | None, marks: int, *, display: bool = False
) -> tuple[str, str, tuple[bytes, int, int] | None]:
    """Native text and grayscale raster of the same byte-verified bounded crop."""
    with pdfium.PdfDocument(data) as pdf:
        if not 1 <= body.question_page <= len(pdf) <= 200:
            _reject()
        page = pdf[body.question_page - 1]
        try:
            w, h = page.get_size()
            if (
                not all(math.isfinite(v) and 0 < v <= MAX_PAGE_SIDE_PT for v in (w, h))
                or page.get_rotation() != 0
                or tuple(page.get_cropbox()) != (0, 0, w, h)
                or tuple(page.get_mediabox()) != (0, 0, w, h)
            ):
                _reject()
            c = body.crop
            if not (0 <= c.left < c.right <= w and 0 <= c.bottom < c.top <= h):
                _reject()
            tp = page.get_textpage()
            try:
                count = tp.count_chars()
                if not 0 < count <= MAX_CHARS:
                    _reject()
                # A crop that merely intersects a glyph may yield native text
                # despite clipping its visible strokes. Reject all positive-area
                # glyph boxes crossing any edge, rather than trusting extraction.
                for i in range(count):
                    left, bottom, right, top = tp.get_charbox(i)
                    if not all(math.isfinite(x) for x in (left, bottom, right, top)):
                        _reject()
                    if left >= right or bottom >= top:
                        continue
                    intersects = left < c.right and right > c.left and bottom < c.top and top > c.bottom
                    if intersects and not (
                        c.left <= left <= right <= c.right and c.bottom <= bottom <= top <= c.top
                    ):
                        _reject()
                full = tp.get_text_range().replace("\r\n", "\n").replace("\r", "\n")
                selected = tp.get_text_bounded(c.left, c.bottom, c.right, c.top, errors="strict")
                selected = selected.replace("\r\n", "\n").replace("\r", "\n")
            finally:
                tp.close()
            if not exact_native_question(full, selected, body.question_number, prompt, limit, marks):
                _reject()
            flat_crop = _flat(selected)
            printed_marker = _NUMBER.match(flat_crop)
            suffix = f" (Answer in {limit} words) {marks}"
            if printed_marker is None or not flat_crop.endswith(suffix):
                _reject()
            # Hash the literal native crop prompt, not a caller or app-row text.
            native_digest = prompt_digest(flat_crop[printed_marker.end() : -len(suffix)])
            if native_digest != body.transcription_sha256 or native_digest != body.question_prompt_sha256:
                _reject()
            bitmap = page.render(
                scale=RENDER_SCALE,
                crop=(c.left, c.bottom, w - c.right, h - c.top),
                grayscale=True,
                may_draw_forms=False,
                draw_annots=False,
            )
            try:
                bw, bh = bitmap.width, bitmap.height
                if (
                    bw != RENDER_SCALE * (c.right - c.left)
                    or bh != RENDER_SCALE * (c.top - c.bottom)
                    or bitmap.stride < bw
                    or bitmap.stride * bh > MAX_PAGE_SIDE_PT**2 * RENDER_SCALE**2 + 11520
                ):
                    _reject()
                pixels = bytes(bitmap.buffer)
                if len(pixels) != bitmap.stride * bh:
                    _reject()
                digest = hashlib.sha256(f"pdfium-gray-v1:{bw}:{bh}:".encode())
                nonwhite = False
                if display and bw * bh > MAX_DISPLAY_PIXELS:
                    _reject()
                rows = []
                for y in range(bh):
                    row = pixels[y * bitmap.stride : y * bitmap.stride + bw]
                    digest.update(row)
                    if display:
                        rows.append(row)
                    nonwhite = nonwhite or min(row) < 250
                if not nonwhite:
                    _reject()
                return (
                    native_digest,
                    digest.hexdigest(),
                    (_png_gray(bw, bh, rows), bw, bh) if display else None,
                )
            finally:
                bitmap.close()
        finally:
            page.close()


def _recheck(
    conn: sqlite3.Connection, body: NativeSourceIn, *, display: bool = False
) -> tuple[NativePreflightOut, tuple[bytes, int, int] | None]:
    q = validate_local_paper(conn, body)
    doc = get_document(conn, body.paper_document_id)
    if not doc or doc["kind"] != "pdf" or doc["scanned"] or doc["sha256"] != body.paper_sha256:
        _reject()
    try:
        local_source_path(doc["path"], canonical=True)
        data = _verified_bytes(doc["path"], body.paper_sha256, MAX_PDF)
        native, raster, image = _source_proof(data, body, q.prompt, q.word_limit, q.marks, display=display)
    except (OSError, ValueError, RuntimeError, pdfium.PdfiumError, UnicodeError):
        _reject()
    identity = {
        "scheme": "mains-local-native-v1",
        "request": body.model_dump(mode="json", include=set(NativeSourceIn.model_fields)),
        "marks": q.marks,
        "word_limit": q.word_limit,
        "native_transcription_sha256": native,
        "crop_raster_sha256": raster,
    }
    challenge = hashlib.sha256(
        json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    return NativePreflightOut(
        challenge_digest=challenge, crop_raster_sha256=raster, native_transcription_sha256=native
    ), image


def preflight(conn: sqlite3.Connection, body: NativeSourceIn) -> NativePreflightOut:
    return _recheck(conn, body)[0]


def crop_display(conn: sqlite3.Connection, body: NativeCropDisplayIn) -> NativeCropDisplayOut:
    proof, image = _recheck(conn, body, display=True)
    if body.expected_digest != proof.challenge_digest or image is None:
        _reject()
    png, width, height = image
    return NativeCropDisplayOut(
        challenge_digest=proof.challenge_digest,
        crop_raster_sha256=proof.crop_raster_sha256,
        width=width,
        height=height,
        png_sha256=hashlib.sha256(png).hexdigest(),
        png_base64=base64.b64encode(png).decode("ascii"),
    )


def confirm(conn: sqlite3.Connection, body: NativeConfirmIn) -> NativeConfirmedOut:
    if not body.confirmed:
        _reject()
    fresh = preflight(conn, body)
    if fresh.challenge_digest != body.expected_digest:
        _reject()
    return NativeConfirmedOut(
        challenge_digest=fresh.challenge_digest,
        crop_raster_sha256=fresh.crop_raster_sha256,
        native_transcription_sha256=fresh.native_transcription_sha256,
    )
