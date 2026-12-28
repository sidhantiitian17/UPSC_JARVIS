"""Disposable PDF render/OCR worker for the answer preview and for reading book pages."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path
from typing import NoReturn

import pypdfium2 as pdfium

try:
    import resource
except ImportError:  # Windows has no POSIX resource limits; the parent's deadline still applies
    resource = None

MAX_PDF = 8 * 1024 * 1024
MAX_PAGES = 3
MAX_SELECTED_PAGE = 10_000
MAX_PIXELS = 6_000_000
MAX_SIDE = 3200
MAX_TEXT = 16_000
MAX_RESULT_BYTES = 256_000
if __package__:
    from .ocr_engine import child_env, no_window, trusted_engine
else:
    from ocr_engine import child_env, no_window, trusted_engine
SCALE = 2.5
READ_DPI = 300
MAX_READ_SIDE = 6000
MAX_READ_PIXELS = 24_000_000
MAX_PAGE_TEXT = 60_000
MAX_TSV = 32_000_000


def fit_scale(width: float, height: float) -> float:
    """300 dpi, or less when the page would become larger than the limits."""
    if not all(math.isfinite(d) and d > 0 for d in (width, height)):
        raise ValueError
    # One pixel of room on each side, because the size is rounded up.
    side = (MAX_READ_SIDE - 1) / max(width, height)
    area = math.sqrt(MAX_READ_PIXELS / ((width + 1) * (height + 1)))
    scale = min(READ_DPI / 72, side, area)
    while math.ceil(width * scale) * math.ceil(height * scale) > MAX_READ_PIXELS:
        scale *= 0.99
    return scale


def _render(
    page,
    dest: Path,
    scale: float = SCALE,
    max_side: int = MAX_SIDE,
    max_pixels: int = MAX_PIXELS,
) -> tuple[int, int]:
    width, height = page.get_size()
    if not all(math.isfinite(d) and d > 0 for d in (width, height)):
        raise ValueError
    w, h = math.ceil(width * scale), math.ceil(height * scale)
    if max(w, h) > max_side or w * h > max_pixels:
        raise ValueError
    bitmap = page.render(scale=scale, grayscale=True, may_draw_forms=False, draw_annots=False)
    try:
        if (
            bitmap.width != w
            or bitmap.height != h
            or bitmap.stride < w
            or bitmap.stride * h > max_pixels + max_side * 4
        ):
            raise ValueError
        data = bytes(bitmap.buffer)
        with dest.open("wb") as file:
            file.write(f"P5\n{w} {h}\n255\n".encode("ascii"))
            for i in range(h):
                start = i * bitmap.stride
                file.write(data[start : start + w])
        return w, h
    finally:
        bitmap.close()


def read_tsv(raw: str) -> dict:
    """Page text with exact word positions. Lines and paragraphs follow Tesseract's own layout."""
    text = ""
    words: list[dict] = []
    before: tuple[str, ...] | None = None
    for line in raw.splitlines():
        cells = line.split("\t", 11)
        if len(cells) != 12 or cells[0] != "5" or not cells[11].strip():
            continue
        word, confidence = cells[11].strip(), float(cells[10])
        if confidence < 0 or not word.isprintable():
            continue
        place = tuple(cells[1:5])  # page, block, paragraph, line
        if before is not None:
            text += " " if place == before else "\n" if place[:3] == before[:3] else "\n\n"
        before = place
        words.append(
            {
                "text": word,
                "start": len(text),
                "end": len(text) + len(word),
                "confidence": round(min(confidence, 100.0), 1),
                "box": [int(cell) for cell in cells[6:10]],
            }
        )
        text += word
        if len(text) > MAX_PAGE_TEXT:
            raise ValueError
    average = round(sum(word["confidence"] for word in words) / len(words), 1) if words else None
    return {"text": text, "confidence": average, "words": words}


def read_page(source: Path, number: int, engine: Path, languages: str, single_block: bool) -> dict:
    """One PDF page or one image file, with a confidence and a box for every word."""
    width = height = 0
    dpi: list[str] = []
    if source.suffix.lower() == ".pdf":
        image = Path("page.pgm")
        with pdfium.PdfDocument(str(source)) as pdf:
            if not 1 <= number <= len(pdf):
                raise ValueError
            page = pdf[number - 1]
            try:
                scale = fit_scale(*page.get_size())
                width, height = _render(page, image, scale, MAX_READ_SIDE, MAX_READ_PIXELS)
            finally:
                page.close()
        dpi = ["--dpi", str(max(150, round(scale * 72)))]
    else:
        # A plain local name: some Tesseract builds cannot open non-English file names.
        image = Path("page" + source.suffix.lower())
        image.write_bytes(source.read_bytes())
    try:
        done = subprocess.run(
            [str(engine), str(image), "out", "-l", languages, "--psm", "6" if single_block else "3", *dpi]
            + ["-c", "tessedit_create_tsv=1", "-c", "tessedit_create_txt=0"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=child_env(),
            timeout=170,
            check=False,
            **no_window(),
        )
        if done.returncode != 0:
            raise RuntimeError
        with Path("out.tsv").open("rb") as file:
            raw = file.read(MAX_TSV + 1)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError from exc
    if len(raw) > MAX_TSV:
        raise ValueError
    return {"page": number, "width": width, "height": height, **read_tsv(raw.decode("utf-8"))}


def _ocr(
    image: Path, output: Path, engine: Path | None = None, *, marks: bool = False
) -> str | dict:
    try:
        engine = engine or trusted_engine()
        if engine is None:
            raise RuntimeError
        result = subprocess.run(
            [str(engine), str(image), str(output), "-l", "eng", "--psm", "6", "--dpi", "180"]
            + (["txt", "tsv"] if marks else []),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=7,
            check=False,
            **no_window(),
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
        if not marks:
            return text
        with output.with_suffix(".tsv").open("rb") as file:
            tsv = file.read(512_001)
        if len(tsv) > 512_000:
            raise ValueError
        unclear = [
            {"text": word["text"], "box": word["box"]}
            for word in read_tsv(tsv.decode("utf-8"))["words"]
            if word["confidence"] < 65 and len(word["text"]) <= 120
        ]
        return {"text": text, "unclear": unclear[:60], "unclear_truncated": len(unclear) > 60}
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError from exc


class _Arguments(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        raise ValueError(message)


def _page_number(value: str) -> int:
    if not value.isascii() or not value.isdigit() or not 1 <= int(value) <= MAX_SELECTED_PAGE:
        raise ValueError
    return int(value)


def _limit(reading: bool) -> None:
    # Resource limits supplement the parent process-group deadline; they are
    # not an OS sandbox and do not authorize access to other local files.
    if resource is None:
        return
    size = (32 if reading else 16) * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_FSIZE, (size, size))
    seconds = 170 if reading else 20
    resource.setrlimit(resource.RLIMIT_CPU, (seconds, seconds))
    if sys.platform.startswith("linux"):  # macOS does not support this limit reliably
        memory = (2048 if reading else 768) * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (memory, memory))


def main(argv: list[str] | None = None) -> int:
    try:
        parser = _Arguments(add_help=False, allow_abbrev=False)
        parser.add_argument("--engine", type=Path)
        parser.add_argument("--page", type=_page_number)
        parser.add_argument("--read", type=Path)
        parser.add_argument("--languages", default="eng", choices=("eng", "hin", "eng+hin"))
        parser.add_argument("--single-block", action="store_true")
        parser.add_argument("--page-count", action="store_true")
        args = parser.parse_args(argv)
        _limit(args.read is not None)
        if args.read is not None:
            if args.engine is None:
                raise RuntimeError
            result = read_page(args.read, args.page or 1, args.engine, args.languages, args.single_block)
            sys.stdout.buffer.write(json.dumps(result, ensure_ascii=True).encode("ascii"))
            return 0
        selected_page = args.page
        raw = sys.stdin.buffer.read(MAX_PDF + 1)
        if len(raw) > MAX_PDF or not raw.startswith(b"%PDF-"):
            raise ValueError
        pages = []
        with pdfium.PdfDocument(raw) as pdf:
            if args.page_count:
                count = len(pdf)
                if count < 1:
                    raise ValueError
                sys.stdout.buffer.write(str(count).encode("ascii"))
                return 0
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
                    width, height = _render(page, image)
                finally:
                    page.close()
                if selected_page is not None:
                    text = _ocr(image, Path(f"page-{index + 1}"), args.engine)
                    pages.append({"page": index + 1, "text": text})
                    continue
                parsed = _ocr(image, Path(f"page-{index + 1}"), args.engine, marks=True)
                for word in parsed["unclear"]:
                    x, y, w, h = word["box"]
                    if min(x, y) < 0 or min(w, h) < 1 or x + w > width or y + h > height:
                        raise ValueError
                pages.append({"page": index + 1, "width": width, "height": height, **parsed})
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
