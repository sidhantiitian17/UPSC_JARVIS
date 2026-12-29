"""Strict two-row paired-option overlay for an independently bound OCR crop.

This helper does not re-OCR or repair text; its result cannot change raw gates.
Visual provenance must be verified by the caller; the booleans here cannot
authenticate independent review.
"""
import re

from pilot_guards import SHA, digest_bytes

LABEL = re.compile(r"\(\s*(?:[a-z]{1,5}|[0-9]{1,3})\s*\)", re.I)
FOOTER = re.compile(r"\b(?:P\s*\.\s*T\s*\.\s*O\s*\.?|turn\s+over|page\s+\d+|continued\s+on|अगले\s+पृष्ठ)\b", re.I)
TABLE = re.compile(r"\||\t|\btable\b|\bcolumn\s+[IVX]+\b|तालिका", re.I)
LETTER = re.compile(r"[a-zA-Z]")
DEVA = re.compile(r"[\u0900-\u097f]")
ROW = {
    "ab": re.compile(r"^\((a)\)[ ]+(.+?)[ ]+\((b)\)[ ]+(.+?) *$", re.I),
    "cd": re.compile(r"^\((c)\)[ ]+(.+?)[ ]+\((d)\)[ ]+(.+?) *$", re.I),
}


def refuse(reason):
    return {"status": "unresolved", "reason": reason, "review_only": True,
            "owner_reviewed": False, "owner_verified": False, "importable": False}


def _geometry(proof):
    dims, boxes = proof.get("source_dimensions"), proof.get("boxes")
    if (not isinstance(dims, list) or len(dims) != 2 or
            any(type(d) is not int or d <= 0 for d in dims)):
        return False
    if not isinstance(boxes, list) or len(boxes) != 4:
        return False
    for box in boxes:
        if (not isinstance(box, list) or len(box) != 4 or
                any(type(v) is not int for v in box)):
            return False
        x0, y0, x1, y1 = box
        if not (0 <= x0 < x1 <= dims[0] and 0 <= y0 < y1 <= dims[1]):
            return False
    a, b, c, d = boxes
    return (a[2] <= b[0] and c[2] <= d[0]
            and max(a[1], b[1]) < min(a[3], b[3])
            and max(c[1], d[1]) < min(c[3], d[3])
            and max(a[3], b[3]) <= min(c[1], d[1]))


def paired_overlay(raw, binding, proof):
    if not isinstance(raw, str) or not raw or len(raw) > 20000 or "\r" in raw:
        return refuse("raw-shape")
    if not isinstance(binding, dict) or not isinstance(proof, dict):
        return refuse("binding-shape")
    question, lang = binding.get("question"), binding.get("language")
    if type(question) is not int or question <= 0 or lang not in ("en", "hi"):
        return refuse("scope")
    for k in ("source_sha256", "crop_sha256"):
        v = binding.get(k)
        if not isinstance(v, str) or not SHA.fullmatch(v) or proof.get(k) != v:
            return refuse("binding")
    if proof.get("question") != question or proof.get("language") != lang:
        return refuse("binding")
    if proof.get("raw_sha256") != digest_bytes(raw.encode()):
        return refuse("raw-binding")
    if (proof.get("independent_visual") is not True
            or proof.get("layout") != "paired-terminal-options"
            or proof.get("contains_table") is not False
            or proof.get("single_question") is not True
            or not _geometry(proof)):
        return refuse("independent-geometry")
    if FOOTER.search(raw) or TABLE.search(raw):
        return refuse("footer-or-table")
    # Only an optional terminal newline is permitted, not extra lines or gaps.
    lines = raw.removesuffix("\n").split("\n")
    if len(lines) < 3 or any(not line.strip() for line in lines):
        return refuse("terminal-lines")
    stem = "\n".join(lines[:-2])
    if (not re.match(rf"^\s*{question}\.\s+\S", stem) or LABEL.search(stem)
            or re.search(r"(?im)^\s*(?:Q(?:uestion)?[ .]+[0-9]+|[0-9]{2,}\.)", "\n".join(lines[1:-2]))):
        return refuse("stem-anchor-or-extra-label")
    if lang == "en" and (len(LETTER.findall(stem)) < 8 or DEVA.search(raw)):
        return refuse("script")
    if lang == "hi" and len(DEVA.findall(stem)) < 8:
        return refuse("script")
    # Preserve exact offsets from original raw string. Reject other labels
    # before, inside or after option text rather than guessing nested groups.
    base = len(stem) + 1
    spans, options = [], []
    for key, line in zip(("ab", "cd"), lines[-2:]):
        m = ROW[key].fullmatch(line)
        if m is None:
            return refuse("paired-label-order")
        for i in (1, 3):
            lab = m.group(i).lower()
            value = m.group(i + 1).rstrip(" ")
            start, end = base + m.start(i + 1), base + m.start(i + 1) + len(value)
            if not value.strip() or LABEL.search(value):
                return refuse("empty-or-extra-label")
            spans.append([base + m.start(i) - 1, end])
            options.append({"label": lab, "span": [start, end], "text": raw[start:end]})
        base += len(line) + 1
    provided = proof.get("label_spans")
    if (not isinstance(provided, list) or len(provided) != 4
            or any(not isinstance(s, list) or len(s) != 2
                   or any(type(v) is not int for v in s) for s in provided)
            or provided != spans):
        return refuse("visual-span-proof")
    return {"status": "paired-options-review-candidate", "question": question,
            "language": lang, "source_sha256": binding["source_sha256"],
            "crop_sha256": binding["crop_sha256"], "raw_sha256": proof["raw_sha256"],
            "options": options, "stem_span": [0, len(stem)],
            "review_only": True, "owner_reviewed": False,
            "owner_verified": False, "importable": False}
