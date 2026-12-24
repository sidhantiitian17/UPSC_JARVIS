"""Disposable Linux PDF render/OCR worker. Invoked by local owner preview only."""

from __future__ import annotations

import json
import math
import resource
import subprocess
import sys
from pathlib import Path

import pypdfium2 as pdfium

MAX_PDF = 8 * 1024 * 1024
MAX_PAGES = 3
MAX_SELECTED_PAGE = 10_000
MAX_PIXELS = 6_000_000
MAX_SIDE = 3200
MAX_TEXT = 16_000
MAX_RESULT_BYTES = 256_000
if __package__:
    from .ocr_engine import trusted_engine
else:
    from ocr_engine import trusted_engine
SCALE = 2.5


def _render(page, dest: Path) -> None:
    width, height = page.get_size()
    if not all(math.isfinite(d) and d > 0 for d in (width, height)):
        raise ValueError
    w, h = math.ceil(width * SCALE), math.ceil(height * SCALE)
    if max(w, h) > MAX_SIDE or w * h > MAX_PIXELS:
        raise ValueError
    bitmap = page.render(scale=SCALE, grayscale=True, may_draw_forms=False, draw_annots=False)
    try:
        if (
            bitmap.width != w
            or bitmap.height != h
            or bitmap.stride < w
            or bitmap.stride * h > MAX_PIXELS + MAX_SIDE * 4
        ):
            raise ValueError
        data = bytes(bitmap.buffer)
        with dest.open("wb") as file:
            file.write(f"P5\n{w} {h}\n255\n".encode("ascii"))
            for i in range(h):
                start = i * bitmap.stride
                file.write(data[start : start + w])
    finally:
        bitmap.close()


def _ocr(image: Path, output: Path) -> str:
    try:
        engine = trusted_engine()
        if engine is None:
            raise RuntimeError
        result = subprocess.run(
            [str(engine), str(image), str(output), "-l", "eng", "--psm", "6", "--dpi", "180"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=7,
            check=False,
        )
        if result.returncode != 0:
            raise RuntimeError
        with output.with_suffix(".txt").open("rb") as file:
            raw = file.read(MAX_TEXT * 4 + 1)
        if len(raw) > MAX_TEXT * 4:
            raise ValueError
        text = raw.decode("utf-8").strip()
        if "\x00" in text or len(text) > MAX_TEXT:
            raise ValueError
        return text
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError from exc


def main() -> int:
    # Resource limits supplement the parent process-group deadline; they are
    # not an OS sandbox and do not authorize access to other local files.
    resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
    try:
        selected_page = None
        if len(sys.argv) != 1:
            if (
                len(sys.argv) != 3
                or sys.argv[1] != "--page"
                or not sys.argv[2].isascii()
                or not sys.argv[2].isdigit()
            ):
                raise ValueError
            selected_page = int(sys.argv[2])
            if not 1 <= selected_page <= MAX_SELECTED_PAGE:
                raise ValueError
        raw = sys.stdin.buffer.read(MAX_PDF + 1)
        if len(raw) > MAX_PDF or not raw.startswith(b"%PDF-"):
            raise ValueError
        pages = []
        with pdfium.PdfDocument(raw) as pdf:
            if selected_page is None:
                if not 1 <= len(pdf) <= MAX_PAGES:
                    raise ValueError
                indexes = range(len(pdf))
            else:
                if not selected_page <= len(pdf) <= MAX_SELECTED_PAGE:
                    raise ValueError
                indexes = (selected_page - 1,)
            for index in indexes:
                page = pdf[index]
                try:
                    image = Path(f"page-{index + 1}.pgm")
                    _render(page, image)
                finally:
                    page.close()
                text = _ocr(image, Path(f"page-{index + 1}"))
                pages.append({"page": index + 1, "text": text})
        combined = "\n\n".join(page["text"] for page in pages).strip()
        if not combined or len(combined) > MAX_TEXT:
            raise ValueError
        encoded = json.dumps({"pages": pages, "text": combined}, ensure_ascii=True).encode("ascii")
        if len(encoded) > MAX_RESULT_BYTES:
            raise ValueError
        sys.stdout.buffer.write(encoded)
        return 0
    except RuntimeError:
        return 3
    except Exception:
        # This disposable boundary sanitizes native parser failures.
        return 2


if __name__ == "__main__":
    sys.exit(main())
