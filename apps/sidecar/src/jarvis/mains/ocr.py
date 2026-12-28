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
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from threading import Lock
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.mains import ocr_engine
from jarvis.mains.ocr_engine import LANGUAGE_NAMES, child_env, no_window

MAX_PDF = 8 * 1024 * 1024
MAX_ENCODED = 4 * ((MAX_PDF + 2) // 3)
MAX_BODY = MAX_ENCODED + 128
MAX_TEXT = 16_000
MAX_SELECTED_PAGE = 10_000
_PREVIEW_LEASE = Lock()
MAX_RESULT_BYTES = 256_000
MAX_PAGE_TEXT = 60_000
MAX_PAGE_RESULT_BYTES = 8_000_000
READABLE = (".pdf", ".png", ".jpg", ".jpeg", ".pgm")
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


class UnclearWord(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=120)
    box: tuple[int, int, int, int]


class AnswerPageSuggestion(PageSuggestion):
    width: int = Field(ge=1, le=3200)
    height: int = Field(ge=1, le=3200)
    unclear: list[UnclearWord] = Field(max_length=60)
    unclear_truncated: bool


class OcrPreview(BaseModel):
    status: Literal["machine-suggestion"] = "machine-suggestion"
    engine: Literal["tesseract"] = "tesseract"
    language: Literal["eng"] = "eng"
    source_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    pages: list[PageSuggestion] = Field(min_length=1, max_length=3)
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    limitations: str = LIMITATIONS


class AnswerOcrPreview(OcrPreview):
    pages: list[AnswerPageSuggestion] = Field(min_length=1, max_length=3)


class OcrWord(BaseModel):
    """One word: its exact place in the page text and its box (left, top, width, height) in pixels."""

    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1)
    start: int = Field(ge=0)
    end: int = Field(ge=1)
    confidence: float = Field(ge=0, le=100)
    box: tuple[int, int, int, int]


class OcrPage(BaseModel):
    """Machine reading of one page. Confidence is Tesseract's own 0-100 figure, not proven accuracy."""

    model_config = ConfigDict(extra="forbid")
    page: int = Field(ge=1)
    text: str = Field(max_length=MAX_PAGE_TEXT)
    confidence: float | None = Field(ge=0, le=100)
    width: int = Field(ge=0)  # 0 for an image file, whose own pixels the boxes refer to
    height: int = Field(ge=0)
    words: list[OcrWord]


class OcrUnavailable(RuntimeError):
    pass


class OcrStopped(RuntimeError):
    """The caller asked to stop; no text was kept."""


class OcrBusy(RuntimeError):
    pass


def engine_available() -> bool:
    # The answer PDF preview reads English, so it needs the program and its English data.
    engine = ocr_engine.find_engine()
    return engine is not None and "eng" in engine.languages


def decode_pdf(body: OcrIn) -> bytes:
    try:
        raw = base64.b64decode(body.pdf_base64, validate=True)
    except ValueError:
        raise ValueError("Invalid PDF bytes.") from None
    if not raw.startswith(b"%PDF-") or len(raw) > MAX_PDF:
        raise ValueError("Unsupported or oversized PDF.")
    return raw


def child_options() -> dict:
    """Own process group on POSIX; no console window and low priority on Windows."""
    if sys.platform == "win32":
        return {"creationflags": 0x08000000 | 0x00004000}  # CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
    return {"start_new_session": True}


def worker_command() -> list[str]:
    if getattr(sys, "frozen", False):  # a packaged program has no separate Python to run a script with
        return [sys.executable, "--ocr-worker"]
    return [sys.executable, str(Path(__file__).with_name("ocr_worker.py"))]


def _kill_group(proc: subprocess.Popen) -> None:
    if sys.platform == "win32":
        root = os.environ.get("SystemRoot", r"C:\Windows")
        try:  # the worker's Tesseract child must stop too
            subprocess.run(
                [rf"{root}\System32\taskkill.exe", "/T", "/F", "/PID", str(proc.pid)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
                **no_window(),
            )
        except (OSError, subprocess.SubprocessError):
            proc.kill()
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def _engine_args() -> list[str]:
    engine = ocr_engine.find_engine()
    return [] if engine is None else ["--engine", str(engine.path)]


@contextmanager
def preview_lease() -> Iterator[None]:
    """The one local-OCR lease: preview and single-image reads share it."""
    if not _PREVIEW_LEASE.acquire(blocking=False):
        raise OcrBusy("Local OCR preview already running.")
    try:
        yield
    finally:
        _PREVIEW_LEASE.release()


def preview(raw: bytes, *, selected_page: int | None = None) -> OcrPreview:
    # Lease is owned by the actual synchronous worker, not the async request.
    # Cancelling a request cannot release it while the worker is still alive.
    with preview_lease():
        return _preview(raw, selected_page=selected_page)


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
                        *worker_command(),
                        *_engine_args(),
                        *([] if selected_page is None else ["--page", str(selected_page)]),
                    ],
                    cwd=directory,
                    env=child_env(),
                    stdin=source,
                    stdout=sink,
                    stderr=subprocess.DEVNULL,
                    **child_options(),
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
            model = AnswerOcrPreview if selected_page is None else OcrPreview
            result = model.model_validate(
                {**json.loads(output), "source_sha256": hashlib.sha256(raw).hexdigest()}
            )
            expected = [selected_page] if selected_page is not None else list(range(1, len(result.pages) + 1))
            for page in result.pages:
                if not isinstance(page, AnswerPageSuggestion):
                    continue
                for word in page.unclear:
                    x, y, w, h = word.box
                    if min(x, y) < 0 or min(w, h) < 1 or x + w > page.width or y + h > page.height:
                        raise ValueError
            if [p.page for p in result.pages] != expected or (
                result.text != "\n\n".join(p.text for p in result.pages).strip()
            ):
                raise ValueError
        except (ValueError, TypeError):
            raise OcrUnavailable("Local OCR worker returned invalid preview.") from None
        return result


def pdf_page_count(raw: bytes) -> int:
    """Count source pages in the disposable native parser, without OCR or rendering."""
    if len(raw) > MAX_PDF or not raw.startswith(b"%PDF-"):
        raise ValueError("Unsupported or oversized PDF.")
    # The count-only worker emits only a decimal integer and starts no descendants.
    # Keep untrusted PDFs and native parsing out of the app process.
    try:
        result = subprocess.run(
            [*worker_command(), "--page-count"],
            input=raw,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=child_env(),
            timeout=8,
            check=False,
            **child_options(),
        )
        if result.returncode != 0 or not result.stdout.isdigit() or len(result.stdout) > 10:
            raise ValueError
        count = int(result.stdout)
        if count < 1:
            raise ValueError
    except (ValueError, OSError, subprocess.TimeoutExpired):
        raise ValueError("Could not check the PDF page count.") from None
    return count


def recognise(
    source: Path,
    *,
    page: int = 1,
    languages: str = "eng",
    single_block: bool = False,
    stop: Callable[[], bool] = lambda: False,
    timeout: float = 180,
) -> OcrPage:
    """Read one PDF page or one image file and return its text with a confidence for every word.

    Runs in its own process, so it can be used from a background thread without the app lock. The
    source is only read. `single_block` suits handwriting; leave it off for book pages and columns.
    """
    source = Path(source)
    if (
        source.suffix.lower() not in READABLE
        or not source.is_absolute()
        or not 1 <= page <= MAX_SELECTED_PAGE
    ):
        raise ValueError("Unsupported OCR source.")
    engine = ocr_engine.find_engine()
    if engine is None:
        raise OcrUnavailable("Tesseract OCR was not found on this computer.")
    for code in languages.split("+"):
        if code not in engine.languages:
            raise OcrUnavailable(f"Tesseract has no {LANGUAGE_NAMES.get(code, 'such')} language data.")
    with tempfile.TemporaryDirectory(prefix="jarvis-ocr-", ignore_cleanup_errors=True) as directory:
        output_path = Path(directory) / "result.json"
        with output_path.open("w+b") as sink:
            command = [*worker_command(), "--engine", str(engine.path), "--read", str(source)]
            command += ["--page", str(page), "--languages", languages]
            command += ["--single-block"] if single_block else []
            if stop():
                raise OcrStopped("OCR was stopped.")
            try:
                proc = subprocess.Popen(
                    command,
                    cwd=directory,
                    env=child_env(),
                    stdin=subprocess.DEVNULL,
                    stdout=sink,
                    stderr=subprocess.DEVNULL,
                    **child_options(),
                )
            except OSError:
                raise OcrUnavailable("The OCR worker could not start.") from None
            deadline = time.monotonic() + timeout
            try:
                while True:
                    try:
                        proc.wait(timeout=0.2)
                        break
                    except subprocess.TimeoutExpired:
                        if stop():
                            raise OcrStopped("OCR was stopped.") from None
                        if time.monotonic() > deadline:
                            raise OcrUnavailable("OCR of this page took too long.") from None
            except BaseException:
                _kill_group(proc)
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass
                raise
            if proc.returncode == 2:
                raise ValueError("This page could not be read.")
            if proc.returncode != 0:
                raise OcrUnavailable("Tesseract could not complete.")
            sink.seek(0)
            output = sink.read(MAX_PAGE_RESULT_BYTES + 1)
    try:
        if len(output) > MAX_PAGE_RESULT_BYTES:
            raise ValueError
        result = OcrPage.model_validate_json(output)
        if result.page != page or any(result.text[w.start : w.end] != w.text for w in result.words):
            raise ValueError
    except ValueError:
        raise OcrUnavailable("The OCR worker returned an invalid page.") from None
    return result
