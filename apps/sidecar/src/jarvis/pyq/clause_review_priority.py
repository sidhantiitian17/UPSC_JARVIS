"""Review-priority diagnostic, never verifies or auto-applies tags.

Frozen candidate pairs only. No semantic truth, paper provenance, model, answer
key or external operation. Uses lexical locality and the complete supplied
corpus's document frequency to downweight ubiquitous generic overlap.
"""

import math
import re

_GENERIC = frozenset(
    (
        "india indian government governments country state states national international constitutional "
        "constitution system process policy act laws law related regard reference consider following given "
        "correct statement statements terms period people part provisions article year years development "
        "economic social world question option options answer one two three four"
    ).split()
)


def clauses(text, tokenize):
    # split_question() produces compact whitespace; numbered statements are
    # therefore inline, not necessarily newline prefixed.
    parts = re.split(r"(?<!\w)\d{1,2}[.)]\s+|[!?;]\s+|[.]\s+(?=[A-Z])", text[:12000])
    return [tuple(t for t in tokenize(p) if t not in _GENERIC) for p in parts[:64] if p.strip()]


def grams(tokens, n):
    return {tuple(tokens[i : i + n]) for i in range(max(0, len(tokens) - n + 1))}


def priority(stem, options, paragraph, n, df, tokenize):
    if not stem or not paragraph or n <= 0:
        return 0.0, {}
    qclauses = [c for c in clauses(stem, tokenize) if len(set(c)) >= 2]
    if not qclauses:
        return 0.0, {}
    qset = set(t for c in qclauses for t in c)
    local = [c for c in clauses(paragraph, tokenize) if c]
    choices = [
        tuple(t for t in tokenize(o[:1200]) if t not in _GENERIC and t not in qset) for o in options[:4]
    ]

    # No option selected, ranked, or returned. Choice words only help lexical
    # locality if already co-located with several distinctive stem terms.
    def w(t):
        return math.log(1 + (n + 1) / (1 + df.get(t, 0)))

    def coverage(a, b):
        a = set(a)
        b = set(b)
        return sum(w(t) for t in a & b) / max(1e-12, sum(w(t) for t in a))

    best = 0.0
    stats = {}
    for clause in qclauses:
        cg2 = grams(clause, 2)
        cg3 = grams(clause, 3)
        for i, sent in enumerate(local):
            # Adjacent sentence window is allowed but discounted; no remote
            # clauses or concatenation across unrelated paragraphs.
            for window, discount in (
                (sent, 1.0),
                (sent + local[i + 1], 0.88) if i + 1 < len(local) else (sent, 0.0),
            ):
                if not discount:
                    continue
                overlap = set(clause) & set(window)
                if len(overlap) < 2:
                    continue
                cov = coverage(clause, window)
                rare = sum(df.get(t, 0) <= max(3, n // 100) for t in overlap)
                pairs = len(cg2 & grams(window, 2))
                triples = len(cg3 & grams(window, 3))
                # Require local support from more than merely a generic name.
                specificity = min(1.0, (len(overlap) + rare * 0.5) / 4)
                phrase = min(1.0, (0.55 * pairs + 0.8 * triples))
                opt = max((coverage(c, window) for c in choices if c), default=0.0)
                value = discount * specificity * (0.65 * cov + 0.25 * phrase + 0.1 * opt * cov)
                if value > best:
                    best = value
                    stats = {
                        "local_distinctive_overlap": len(overlap),
                        "local_rare_overlap": rare,
                        "local_pair_hits": pairs,
                        "local_triple_hits": triples,
                        "clause_coverage": round(cov, 8),
                        "local_option_overlap": round(opt, 8),
                        "adjacent_window": discount < 1.0,
                    }
    return round(best, 8), stats
