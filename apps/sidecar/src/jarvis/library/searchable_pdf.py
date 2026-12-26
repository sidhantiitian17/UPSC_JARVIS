"""Searchable copy of a scanned book: the original pages plus an invisible OCR text layer.

Built with pikepdf (not OCRmyPDF, which would need Ghostscript). Each stored word is drawn
invisible (rendering mode 3) over its own box, so search, selection and copy land where the
word is on the scan. The font is a Type0/CID font whose CIDs are the Unicode code points and
whose ToUnicode map says so, which keeps Hindi (Devanagari) searchable without embedding a
font; nothing is ever rendered, so no glyphs are needed. A page the owner corrected, or one
read before word boxes were kept, exports its shown text as one invisible block instead, so
the copy never carries a reading the owner replaced. The original file is never touched.
"""

from __future__ import annotations

import io

import pikepdf

from jarvis.library.ocr_book import PageRecord

FONT_NAME = "/JarvisOcrText"
# The export is built in memory (and returned base64 to the renderer), so refuse
# books past a plain bound instead of multiplying their size in RAM.
MAX_EXPORT_BYTES = 64 << 20
MAX_EXPORT_PAGES = 2000


class TooLarge(ValueError):
    """The book is past the searchable-copy export bound; the message is safe to show."""


def _strip_active(pdf: pikepdf.Pdf) -> None:
    """A searchable copy carries pages and text, never the source's active content."""
    root = pdf.Root
    for key in ("/OpenAction", "/AA"):
        if key in root:
            del root[key]
    if "/Metadata" in root:
        del root["/Metadata"]
    names = root.get("/Names")
    if names is not None:
        for key in ("/EmbeddedFiles", "/JavaScript"):
            if key in names:
                del names[key]
    for key in list(pdf.docinfo.keys()):
        del pdf.docinfo[key]
    for page in pdf.pages:
        if "/AA" in page:
            del page["/AA"]
        annots = page.get("/Annots")
        if annots is not None:
            kept = [a for a in annots if "/A" not in a and "/AA" not in a and "/JS" not in a]
            if len(kept) != len(annots):
                page.Annots = pikepdf.Array(kept)


def _hex(text: str) -> str:
    """UTF-16BE hex; characters outside the BMP cannot be a 2-byte CID, so they become a space."""
    return "".join(f"{ord(ch) if ord(ch) <= 0xFFFF else 0x20:04X}" for ch in text)


def _font(pdf: pikepdf.Pdf, used: set[int]) -> pikepdf.Object:
    codes = sorted(used) or [0x20]
    lines = []
    for at in range(0, len(codes), 100):
        chunk = codes[at : at + 100]
        lines.append(f"{len(chunk)} beginbfchar")
        lines += [f"<{code:04X}> <{code:04X}>" for code in chunk]
        lines.append("endbfchar")
    cmap = (
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
        "/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n"
        "1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
        + "\n".join(lines)
        + "\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n"
    )
    descendant = pdf.make_indirect(
        pikepdf.Dictionary(
            Type=pikepdf.Name("/Font"),
            Subtype=pikepdf.Name("/CIDFontType2"),
            BaseFont=pikepdf.Name("/JarvisOcrInvisible"),
            CIDSystemInfo=pikepdf.Dictionary(Registry="Adobe", Ordering="Identity", Supplement=0),
            FontDescriptor=pikepdf.Dictionary(
                Type=pikepdf.Name("/FontDescriptor"),
                FontName=pikepdf.Name("/JarvisOcrInvisible"),
                Flags=4,
                FontBBox=pikepdf.Array([0, -200, 1000, 900]),
                ItalicAngle=0,
                Ascent=800,
                Descent=-200,
                CapHeight=700,
                StemV=80,
            ),
            DW=500,
            CIDToGIDMap=pikepdf.Name("/Identity"),
        )
    )
    return pdf.make_indirect(
        pikepdf.Dictionary(
            Type=pikepdf.Name("/Font"),
            Subtype=pikepdf.Name("/Type0"),
            BaseFont=pikepdf.Name("/JarvisOcrInvisible"),
            Encoding=pikepdf.Name("/Identity-H"),
            DescendantFonts=pikepdf.Array([descendant]),
            ToUnicode=pdf.make_stream(cmap.encode("ascii")),
        )
    )


Placed = tuple[str, float, float, float, float]


def _placements(record: PageRecord, page_w: float, page_h: float) -> list[Placed]:
    """(text, x, baseline y, font size, horizontal scale %) for one page, in PDF points."""
    if record.source == "ocr" and record.words and record.width > 0 and record.height > 0:
        placed = []
        for word in record.words:
            left, top, width, height = word.box
            if width <= 0 or height <= 0 or not word.text.strip():
                continue
            size = max(1.0, height / record.height * page_h)
            target = width / record.width * page_w
            # DW is 500/1000 em, so a word is naturally len*size/2 wide; stretch it onto its box.
            scale = min(1000.0, max(10.0, 200.0 * target / (len(word.text) * size)))
            placed.append(
                (
                    word.text,
                    left / record.width * page_w,
                    page_h - (top + height) / record.height * page_h,
                    size,
                    scale,
                )
            )
        if placed:
            return placed
    text = " ".join(record.shown.split())
    return [(text, 36.0, page_h - 36.0, 10.0, 100.0)] if text else []


def build(content: bytes, records: list[PageRecord | None]) -> bytes:
    """A new PDF: every original page, with its invisible text layer where a reading exists."""
    if len(content) > MAX_EXPORT_BYTES:
        raise TooLarge(
            f"This book is too large for a searchable copy (limit {MAX_EXPORT_BYTES >> 20} MB)."
        )
    with pikepdf.open(io.BytesIO(content)) as pdf:
        if len(pdf.pages) > MAX_EXPORT_PAGES:
            raise TooLarge(
                f"This book is too large for a searchable copy (limit {MAX_EXPORT_PAGES} pages)."
            )
        _strip_active(pdf)
        per_page = []
        used: set[int] = set()
        for index, page in enumerate(pdf.pages):
            record = records[index] if index < len(records) else None
            if record is None or record.failed or not record.shown.strip():
                per_page.append([])
                continue
            box = page.mediabox
            page_w, page_h = float(box[2]) - float(box[0]), float(box[3]) - float(box[1])
            placed = _placements(record, page_w, page_h)
            per_page.append(placed)
            used.update(ord(ch) for text, *_ in placed for ch in text if ord(ch) <= 0xFFFF)
        font = _font(pdf, used)
        for page, placed in zip(pdf.pages, per_page, strict=False):
            if not placed:
                continue
            resources = page.get("/Resources")
            if resources is None:
                resources = page.Resources = pikepdf.Dictionary()
            fonts = resources.get("/Font")
            if fonts is None:
                fonts = resources.Font = pikepdf.Dictionary()
            name = FONT_NAME
            suffix = 0
            while name in fonts:
                suffix += 1
                name = f"{FONT_NAME}{suffix}"
            fonts[name] = font
            # ActualText carries the true Unicode for readers that ignore ToUnicode (pdfium does
            # for a font with no embedded glyphs); the Tj itself keeps position and search.
            ops = []
            for text, x, y, size, scale in placed:
                coded = _hex(text)
                ops.append(f"/Span << /ActualText <FEFF{coded}> >> BDC")
                ops.append(
                    f"BT 3 Tr {name} {size:.2f} Tf {scale:.1f} Tz "
                    f"1 0 0 1 {x:.2f} {y:.2f} Tm <{coded}> Tj ET EMC"
                )
            layer = pdf.make_stream(("\n".join(ops) + "\n").encode("ascii"))
            old = page.get("/Contents")
            if old is None:
                page.Contents = layer
            elif isinstance(old, pikepdf.Array):
                page.Contents = pikepdf.Array([*old, layer])
            else:
                page.Contents = pikepdf.Array([old, layer])
        out = io.BytesIO()
        pdf.save(out)
        return out.getvalue()
