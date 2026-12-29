"""Fail-closed structural guards for standalone review-only OCR pilots."""
import hashlib
import re
import unicodedata

SHA = re.compile(r"[a-f0-9]{64}\Z")


def digest_bytes(value):
    return hashlib.sha256(value).hexdigest()


def normalize(raw):
    """Normalize presentation whitespace, never rewrite characters or numbers."""
    return "\n".join(
        line.strip()
        for line in unicodedata.normalize("NFC", raw).replace("▁", " ").splitlines()
    ).strip()


def validate_scope(expected_ids, regions, page_sizes):
    """Require a complete, nonoverlapping, bounded synthetic or caller-supplied plan."""
    if len(expected_ids) != len(set(expected_ids)) or len(regions) != len(expected_ids):
        raise ValueError("scope cardinality")
    seen = {}
    for region in regions:
        identity, page, rect = region["identity"], region["page"], region["bbox"]
        if identity not in expected_ids or identity in seen:
            raise ValueError("scope identity")
        if type(page) is not int or page not in page_sizes:
            raise ValueError("unknown page")
        width, height = page_sizes[page]
        if len(rect) != 4 or any(type(x) is not int for x in rect):
            raise ValueError("rectangle format")
        x0, y0, x1, y1 = rect
        if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
            raise ValueError("rectangle bounds")
        if not SHA.fullmatch(str(region["crop_sha256"])):
            raise ValueError("crop digest")
        for old_page, old in seen.values():
            if page == old_page and x0 < old[2] and old[0] < x1 and y0 < old[3] and old[1] < y1:
                raise ValueError("overlapping rectangles")
        seen[identity] = (page, rect)
    if set(seen) != set(expected_ids):
        raise ValueError("scope incomplete")


def bound_text(raw, expected_crop_digest, limit=20000):
    """Return normalized text only if provenance and terminal generation are explicit."""
    decoded, normalized = raw.get("decoded"), raw.get("normalized")
    if type(decoded) is not str or type(normalized) is not str:
        raise ValueError("text shape")
    if len(decoded) > limit or len(normalized) > limit:
        raise ValueError("text bounds")
    if not SHA.fullmatch(expected_crop_digest) or raw.get("crop_sha256") != expected_crop_digest:
        raise ValueError("crop binding")
    if digest_bytes(decoded.encode()) != raw.get("decoded_sha256"):
        raise ValueError("decoded text binding")
    if digest_bytes(normalized.encode()) != raw.get("normalized_sha256"):
        raise ValueError("normalized text binding")
    if normalize(decoded) != normalized or raw.get("complete_eos") is not True:
        raise ValueError("normalization or incomplete generation")
    return normalized


def check_nested_labels(stem, expected_numbers, expected_roman):
    """Caller-declared nested structure, independent of top-level identity."""
    numbers = [int(x) for x in re.findall(r"(?m)^\s*([0-9]+)\.\s+", stem)]
    roman = [x.lower() for x in re.findall(r"(?im)^\s*([ivxlcdm]+)\.\s+", stem)]
    return numbers == list(expected_numbers) and roman == list(expected_roman)


def review_status(candidate):
    """Express structure only: no promotion to owner review or import."""
    if type(candidate) is not bool:
        raise ValueError("boolean status required")
    return {
        "status": "structural-review-candidate" if candidate else "unresolved",
        "review_only": True, "owner_reviewed": False, "owner_verified": False, "importable": False,
    }
