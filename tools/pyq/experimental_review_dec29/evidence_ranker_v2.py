"""Untuned review-priority safeguards around bounded English lexical retrieval.

No answer selection, proof of entailment, calibrated probability, or
verification. Exact lexical anchors and possible conflicts are signals only.
"""
import math
import re
import unicodedata
from dataclasses import dataclass

import evidence_ranker as baseline

_MAX_TEXT = 12000
_CAP = re.compile(r"(?<!\w)[A-Z]{2,12}(?!\w)")
_NAME = re.compile(r"(?<!\w)(?:[A-Z][a-z]+)(?:[ -]+(?:[A-Z][a-z]+|of|the|and|for)){1,6}")
_QUOTE = re.compile(r'["“]([^"”\n]{2,100})["”]')
_COMBO = re.compile(
    r"^(?:(?:[0-9]+|[IVX]+)(?:[ ,]+|\s+(?:and|or)\s+))*"
    r"(?:[0-9]+|[IVX]+)(?:\s+only)?$", re.I
)
_DATE = re.compile(r"(?<![\d.])(?:1[0-9]{3}|20[0-9]{2}|[0-9]{4})\b")
_QUANTITY = re.compile(
    r"(?<![\d.])(\d+(?:\.\d+)?)\s*(%|percent\b|per cent\b|km\b|kg\b|"
    r"metres?\b|meters?\b|litres?\b|liters?\b|degrees?\b|tonnes?\b)", re.I)
_NEG = re.compile(r"\b(?:not|no|never|without|neither|nor|cannot)\b", re.I)
_DIRECTION = {
    "increase": re.compile(r"\b(?:increas(?:e|es|ed|ing)|ris(?:e|es|ing)|rose|higher|more)\b", re.I),
    "decrease": re.compile(r"\b(?:decreas(?:e|es|ed|ing)|fall(?:s|ing)?|fell|lower|less)\b", re.I),
    "north": re.compile(r"\bnorth(?:ern|ward)?\b", re.I),
    "south": re.compile(r"\bsouth(?:ern|ward)?\b", re.I),
    "east": re.compile(r"\beast(?:ern|ward)?\b", re.I),
    "west": re.compile(r"\bwest(?:ern|ward)?\b", re.I),
    "before": re.compile(r"\bbefore\b", re.I),
    "after": re.compile(r"\bafter\b", re.I),
}
_OPPOSITE = (("increase", "decrease"), ("north", "south"), ("east", "west"), ("before", "after"))


def _bounded(value):
    if not isinstance(value, str):
        raise ValueError("expected text")
    return unicodedata.normalize("NFC", value[:_MAX_TEXT])


def _units(value):
    return tuple(s.strip() for s in re.split(r"(?<=[.!?;])\s+|\n+", value)[:64] if s.strip())


def _phrase(value):
    return " ".join(value.casefold().split())


def _anchors(value):
    found = {(k, _phrase(m.group(1))) for k in ["quote"] for m in _QUOTE.finditer(value)}
    for m in _NAME.finditer(value):
        name = re.sub(r"^(?:The|What|Which|Why|How) ", "", m.group())
        if len(name.split()) >= 2:
            found.add(("name", _phrase(name)))
    for m in _CAP.finditer(value):
        if m.start() > 0 or m.group() not in {"THE", "WHAT", "WHICH", "WHY", "HOW"}:
            found.add(("acronym", m.group()))
    return tuple(sorted((k, s) for k, s in found if s))[:32]


def _present(anchor, text):
    kind, value = anchor
    if kind == "acronym":
        return re.search(r"(?<!\w)" + re.escape(value) + r"(?!\w)", text) is not None
    return re.search(r"(?<!\w)" + re.escape(value) + r"(?!\w)", _phrase(text)) is not None


def _quantity(text):
    pairs = {}
    for m in _QUANTITY.finditer(text):
        number, unit = m[1].lstrip("0") or "0", m[2].casefold()
        if unit in ("percent", "per cent", "%"):
            unit = "%"
        elif unit.startswith(("metre", "meter")):
            unit = "metre"
        elif unit.startswith(("litre", "liter")):
            unit = "litre"
        else:
            unit = unit.rstrip("s")
        pairs.setdefault(unit, set()).add(number)
    return pairs


def _facts(text):
    return (set(_DATE.findall(text)), _quantity(text),
            {k for k, p in _DIRECTION.items() if p.search(text)},
            bool(_NEG.search(text)))


def _conflicts(clause, candidate):
    d1,q1,r1,n1 = _facts(clause)
    d2,q2,r2,n2 = _facts(candidate)
    signals = set()
    if d1 and d2 and not d1 <= d2:
        signals.add("date")
    if any(unit in q2 and not values <= q2[unit] for unit, values in q1.items()):
        signals.add("quantity")
    for left,right in _OPPOSITE:
        if (left in r1 and right in r2) or (right in r1 and left in r2):
            signals.add("direction")
    if n1 != n2:
        signals.add("polarity")
    return signals


def _complete_facts(clause, candidate):
    d1,q1,r1,n1 = _facts(clause)
    d2,q2,r2,n2 = _facts(candidate)
    return (d1 <= d2 and all(values <= q2.get(unit, set()) for unit, values in q1.items())
            and r1 <= r2 and n1 == n2)


@dataclass(frozen=True)
class Query:
    legacy: baseline.Query
    clauses: tuple
    anchors: tuple
    textual_choices: tuple
    numeric_combination_choices: int


def query(stem, options):
    if not isinstance(options, (tuple, list)):
        raise ValueError("invalid choices")
    stem = _bounded(stem)
    choices = [_bounded(c) for c in options[:16]]
    count = sum(_COMBO.fullmatch(c.strip()) is not None for c in choices)
    textual = tuple(c for c in choices if not _COMBO.fullmatch(c.strip()) and baseline.tokenize(c))
    return Query(baseline.query(stem, textual), _units(stem), _anchors(stem), textual, count)


def score(q, text, n, df):
    """Review priority with conservative caps; no claim of support validity."""
    if not isinstance(q, Query):
        raise ValueError("invalid query")
    text = _bounded(text)
    legacy, meta = baseline.score(q.legacy, text, n, df)
    sentences = _units(text)
    anchors = sum(_present(a, text) for a in q.anchors)
    def anchor_weight(anchor):
        keys = set(baseline.tokenize(anchor[1])) & df.keys()
        # Observed rarity only; absent frequency data is neutral.
        if not keys:
            return 1.0
        weights = baseline._frequencies(n, df, keys)
        return 1.0 + max(weights.values())
    total_weight = math.fsum(anchor_weight(a) for a in q.anchors)
    matched_weight = math.fsum(anchor_weight(a) for a in q.anchors if _present(a, text))
    conflict = set()
    complete = 0
    option_overlap = 0.0
    for clause in q.clauses:
        terms = set(baseline.tokenize(clause))
        own_anchors = _anchors(clause)
        clause_complete = False
        for sentence in sentences:
            cand = set(baseline.tokenize(sentence))
            overlap = len(terms & cand)
            # A conflict check is restricted to lexically aligned clauses.
            if overlap < 2 or overlap * 2 < len(terms):
                continue
            if own_anchors and not all(_present(a, sentence) for a in own_anchors):
                continue
            local_conflict = _conflicts(clause, sentence)
            conflict |= local_conflict
            if terms <= cand and _complete_facts(clause, sentence) and not local_conflict:
                clause_complete = True
            for option in q.textual_choices:
                relevant = set(baseline.tokenize(option)) - terms
                if relevant:
                    option_overlap = max(option_overlap, len(relevant & cand) / len(relevant))
        complete += clause_complete
    fraction = complete / max(1, len(q.clauses))
    anchor_fraction = matched_weight / total_weight if total_weight else 1.0
    # Fixed predeclared heuristic, not fitted on real labels.
    priority = legacy * (0.35 + 0.65 * fraction) * (0.45 + 0.55 * anchor_fraction)
    if conflict:
        priority *= 0.1
        support = "conflict-or-abstain"
    elif complete and complete == len(q.clauses) and anchors == len(q.anchors):
        support = "full-clause-review"
    elif legacy > 0:
        support = "partial-or-abstain"
    else:
        support = "abstain"
    result = {**meta, "support": support, "exact_anchor_matches": anchors,
              "exact_anchor_count": len(q.anchors), "anchor_weighted_coverage": round(anchor_fraction, 8), "complete_clauses": complete,
              "clause_count": len(q.clauses), "option_local_overlap": round(option_overlap, 8),
              "numeric_combination_choices": q.numeric_combination_choices,
              "textual_choices": len(q.textual_choices), "conflict_signals": sorted(conflict),
              "review_only": True, "verified": False}
    return round(priority, 8), result
