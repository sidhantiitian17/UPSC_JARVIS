"""Review-only footer crop proposal, not a proof of OCR or source authenticity.

Caller must independently hash and replay the exact local raster and crop first.
This helper validates metadata equality and proposes a narrower rectangle; it
never writes OCR rows, modifies a document, or marks any source as verified.
"""
import re
from collections.abc import Mapping

_BINDINGS = (
    ("source_sha256", "source_sha256"), ("crop_sha256", "crop_sha256"),
    ("page", "page"), ("lang_expected", "language"), ("column", "column"),
    ("bbox", "bbox"), ("ocr_raster_dimensions", "raster_dimensions"),
)
_DIGEST = re.compile(r"[a-f0-9]{64}")


def propose_crop(row, proof):
    """Return a suggested new rectangle, or None on any ambiguity."""
    if not isinstance(row, Mapping) or not isinstance(proof, Mapping):
        return None
    if any(a not in row or b not in proof or row[a] != proof[b]
           for a, b in _BINDINGS):
        return None
    if any(not isinstance(row[k], str) or not _DIGEST.fullmatch(row[k])
           for k in ("source_sha256", "crop_sha256")):
        return None
    if (row.get("review_only") is not True or row.get("reviewed") is not False
            or row.get("verified") is not False or proof.get("owner_reviewed") is not False
            or proof.get("source_status") != "review-only"):
        return None
    if (row.get("known_right_continuation_ids") != []
            or row.get("known_cross_page_continuation_ids") != []):
        return None
    if (row["lang_expected"] not in ("en", "hi") or row["column"] not in ("left", "right")
            or type(row["page"]) is not int or row["page"] < 1
            or type(proof["page"]) is not int):
        return None
    box, dims = row["bbox"], row["ocr_raster_dimensions"]
    if not (isinstance(box, list) and len(box) == 4 and isinstance(dims, list) and len(dims) == 2):
        return None
    if any(type(v) is not int for v in box + dims):
        return None
    if (not isinstance(proof["bbox"], list) or not isinstance(proof["raster_dimensions"], list)
            or any(type(v) is not int for v in proof["bbox"] + proof["raster_dimensions"])):
        return None
    x0, y0, x1, y1 = box
    width, height = dims
    if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
        return None
    body, cut, footer = (proof.get(key) for key in
                         ("last_body_bottom_exclusive", "crop_end_y", "first_footer_top"))
    if any(type(v) is not int for v in (body, cut, footer)):
        return None
    if not y0 < body < body + 4 <= cut <= footer - 4 < footer < y1:
        return None
    return [x0, y0, x1, cut]
