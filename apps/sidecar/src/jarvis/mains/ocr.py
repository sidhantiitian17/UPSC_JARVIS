"""Bounded local owner OCR preview, no database or model integration.

The native owner picker is normal UI authorization, not a cryptographic receipt
against a compromised renderer. This endpoint takes bytes, never a file path.
The administrator-installed executable remains trusted; no OS sandbox claim.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
from pathlib import Path
from threading import Lock
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.mains.ocr_engine import trusted_engine

MAX_PDF = 8 * 1024 * 1024
MAX_ENCODED = 4 * ((MAX_PDF + 2) // 3)
MAX_BODY = MAX_ENCODED + 128
MAX_TEXT = 16_000
MAX_SELECTED_PAGE = 10_000
_PREVIEW_LEASE = Lock()
MAX_RESULT_BYTES = 256_000
LIMITATIONS = (
    "Local English OCR machine suggestion; handwriting accuracy is unverified. Correct text before use. "
    "Temporary PDF/image/text files are cleaned normally; a crash may leave local residue."
)


class OcrIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    pdf_base64: str = Field(min_length=1, max_length=MAX_ENCODED)


class OcrStatus(BaseModel):
    available: bool
    engine: Literal["tesseract"] = "tesseract"
    language: Literal["eng"] = "eng"
    limitations: str = LIMITATIONS


class PageSuggestion(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    page: int = Field(ge=1, le=MAX_SELECTED_PAGE)
    text: str = Field(max_length=MAX_TEXT)


class OcrPreview(BaseModel):
    status: Literal["machine-suggestion"] = "machine-suggestion"
    engine: Literal["tesseract"] = "tesseract"
    language: Literal["eng"] = "eng"
    source_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    pages: list[PageSuggestion] = Field(min_length=1, max_length=3)
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    limitations: str = LIMITATIONS


class OcrUnavailable(RuntimeError):
    pass


class OcrBusy(RuntimeError):
    pass


def engine_available() -> bool:
    # Executable availability is not a promise of installed traineddata.
    # The system administrator and installed binary remain trusted.
    return trusted_engine() is not None


def decode_pdf(body: OcrIn) -> bytes:
    try:
        raw = base64.b64decode(body.pdf_base64, validate=True)
    except ValueError:
        raise ValueError("Invalid PDF bytes.") from None
    if not raw.startswith(b"%PDF-") or len(raw) > MAX_PDF:
        raise ValueError("Unsupported or oversized PDF.")
    return raw


def _kill_group(proc: subprocess.Popen) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def preview(raw: bytes, *, selected_page: int | None = None) -> OcrPreview:
    # Lease is owned by the actual synchronous worker, not the async request.
    # Cancelling a request cannot release it while the worker is still alive.
    if not _PREVIEW_LEASE.acquire(blocking=False):
        raise OcrBusy("Local OCR preview already running.")
    try:
        return _preview(raw, selected_page=selected_page)
    finally:
        _PREVIEW_LEASE.release()


def _preview(raw: bytes, *, selected_page: int | None) -> OcrPreview:
    if selected_page is not None and (
        type(selected_page) is not int or not 1 <= selected_page <= MAX_SELECTED_PAGE
    ):
        raise ValueError("Invalid selected PDF page.")
    if not raw.startswith(b"%PDF-") or len(raw) > MAX_PDF:
        raise ValueError("Unsupported or oversized PDF.")
    if not engine_available():
        raise OcrUnavailable("Local English OCR is unavailable on this installation.")
    with tempfile.TemporaryDirectory(prefix="jarvis-ocr-") as directory:
        # Private files instead of inherited pipes: an escaped descendant
        # cannot keep communicate()/drain blocked. Worker constrains writes
        # with RLIMIT_FSIZE and emits at most MAX_RESULT_BYTES of JSON.
        input_path = Path(directory) / "input.pdf"
        output_path = Path(directory) / "result.json"
        input_path.write_bytes(raw)
        with input_path.open("rb") as source, output_path.open("w+b") as sink:
            try:
                proc = subprocess.Popen(
                    [
                        sys.executable,
                        str(Path(__file__).with_name("ocr_worker.py")),
                        *([] if selected_page is None else ["--page", str(selected_page)]),
                    ],
                    cwd=directory,
                    env={"LANG": "C.UTF-8", "PATH": "/usr/bin:/bin", "OMP_THREAD_LIMIT": "1"},
                    stdin=source,
                    stdout=sink,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
            except OSError:
                raise OcrUnavailable("Local OCR worker unavailable.") from None
            try:
                proc.wait(timeout=25)
            except BaseException as exc:
                _kill_group(proc)
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    pass
                if isinstance(exc, subprocess.TimeoutExpired):
                    raise OcrUnavailable("Local OCR exceeded the preview deadline.") from None
                raise
            if proc.returncode != 0:
                _kill_group(proc)
                if proc.returncode == 2:
                    raise ValueError("Unsupported PDF, unreadable text or preview bounds exceeded.")
                raise OcrUnavailable("Local OCR could not complete.")
            sink.seek(0)
            output = sink.read(MAX_RESULT_BYTES + 1)
        if len(output) > MAX_RESULT_BYTES:
            raise ValueError("Preview bounds exceeded.")
        try:
            result = OcrPreview.model_validate(
                {**json.loads(output), "source_sha256": hashlib.sha256(raw).hexdigest()}
            )
            expected = [selected_page] if selected_page is not None else list(range(1, len(result.pages) + 1))
            if [p.page for p in result.pages] != expected or (
                result.text != "\n\n".join(p.text for p in result.pages).strip()
            ):
                raise ValueError
        except (ValueError, TypeError):
            raise OcrUnavailable("Local OCR worker returned invalid preview.") from None
        return result
