"""Experimental bounded English retrieval reranking.

Scores are local review priorities only, never answer inference, semantic
verification, calibrated confidence, or evidence of a source's authenticity.
No I/O, network, model, database edits, or owner-confirmation operations.
"""
import math
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

_LIMIT = 12_000
_MAX_TERMS = 1024
_MAX_CHOICES = 16
_STOP = frozenset(
    "the a an in to of for as is was are were be been it with by that this these those "
    "has have had which what when where who why how all only can may and but or than "
    "following statement statements given listed list pairs consider code answer choose select "
    "among regard respect about between each regarding describe describes terms".split()
)
_TOKEN = re.compile(r"[a-zA-Z][a-zA-Z'-]{1,}|\d{4}")
_NAME = re.compile(
    r"(?<!\w)(?:[A-Z][a-z][a-z'-]+|[A-Z]{2,})(?:[ -]+(?:[A-Z][a-z][a-z'-]+|[A-Z]{2,}|of|for|and|the|in)){1,5}"
)


def tokenize(text):
    if not isinstance(text, str):
        raise ValueError("expected text")
    words = []
    for match in _TOKEN.finditer(unicodedata.normalize("NFKC", text[:_LIMIT])):
        word = match.group().casefold().strip("'-")
        if len(word) > 5 and word.endswith("ies"):
            word = word[:-3] + "y"
        elif len(word) > 4 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
            word = word[:-1]
        if word not in _STOP:
            words.append(word)
            if len(words) == _MAX_TERMS:
                break
    return tuple(words)


def _units(text):
    items = re.split(r"(?:[.!?;]\s+|\n\s*\d{1,2}[.)]\s+)", text[:_LIMIT])
    return tuple(tokens for item in items[:64] if (tokens := tokenize(item)))


@dataclass(frozen=True)
class Query:
    stem: tuple
    clauses: tuple
    choices: tuple
    entities: tuple


def query(stem, options):
    if not isinstance(stem, str) or not isinstance(options, Sequence) or isinstance(options, (str, bytes)):
        raise ValueError("invalid query")
    stem = stem[:_LIMIT]
    terms = tokenize(stem)
    choices = tuple(tokens for item in options[:_MAX_CHOICES] if (tokens := tokenize(item)))
    names = (tokenize(match.group()) for match in _NAME.finditer(stem))
    entities = tuple(sorted({name for name in names if 2 <= len(name) <= 8}))[:32]
    return Query(terms, _units(stem) or (terms,), choices, entities)


def _frequencies(n, df, keys):
    if type(n) is not int or n < 1 or n > 1_000_000 or not isinstance(df, Mapping):
        raise ValueError("invalid document frequencies")
    result = {}
    for key in keys:
        value = df.get(key, 0)
        if type(value) is not int or not 0 <= value <= n:
            raise ValueError("invalid document frequency")
        result[key] = math.log(1 + (n + 1) / (1 + value))
    return result


def _bigrams(words):
    return set(zip(words, words[1:]))


def _occurs(needle, words):
    return any(words[i:i + len(needle)] == needle for i in range(len(words) - len(needle) + 1))


def score(q, text, n, df):
    """Return deterministic 0–1 review priority and non-authoritative diagnostics."""
    if not isinstance(q, Query) or not isinstance(text, str):
        raise ValueError("invalid candidate")
    words = tokenize(text)
    terms = set(q.stem)
    keys = terms | {word for option in q.choices for word in option} | {
        word for clause in q.clauses for word in clause
    }
    weights = _frequencies(n, df, keys)

    def coverage(source, candidate):
        source = set(source)
        denominator = math.fsum(weights[word] for word in sorted(source))
        if not denominator:
            return 0.0
        return math.fsum(weights[word] for word in sorted(source & set(candidate))) / denominator

    empty = {"support": "low", "review_only": True, "verified": False, "reason": "empty"}
    if not terms or not words:
        return 0.0, empty
    doc = coverage(q.stem, words)
    best, matched, phrase, joint = 0.0, 0, 0.0, 0.0
    for sentence in _units(text):
        candidate_terms = set(sentence)
        sentence_pairs = _bigrams(sentence)
        for clause in q.clauses:
            overlap = len(set(clause) & candidate_terms)
            if overlap < 2:
                continue
            clause_cov = coverage(clause, sentence)
            pairs = _bigrams(clause)
            local_phrase = len(pairs & sentence_pairs) / max(1, len(pairs))
            option = max((coverage(set(item) - terms, sentence) for item in q.choices), default=0.0)
            local = min(overlap / 3, 1.0) * (
                0.64 * clause_cov + 0.36 * local_phrase + 0.20 * option * clause_cov
            )
            if local > best:
                best, matched, phrase, joint = local, overlap, local_phrase, option
    anchor = any(_occurs(entity, words) for entity in q.entities)
    penalty = 0.55 if q.entities and not anchor else 1.0
    short = min(len(words) / 18.0, 1.0)
    priority = max(0.0, min(1.0, penalty * short * (0.76 * best + 0.24 * doc)))
    diagnostics = {
        "support": "review-priority" if matched >= 2 and (phrase > 0.05 or anchor or joint > 0.15) else "low",
        "review_only": True, "verified": False, "stem_coverage": round(doc, 7),
        "matched_terms": matched, "phrase_coverage": round(phrase, 7),
        "option_overlap": round(joint, 7), "named_anchor_present": anchor,
    }
    return round(priority, 8), diagnostics
