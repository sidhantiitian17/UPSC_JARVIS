"""Grounded rule head: literal match means whole words, in order (M1.11)."""

import pytest

from jarvis.brain.decisions import DecisionClient, DecisionInput


def grounded(answer: str, quote: str) -> str:
    body = DecisionInput(prompt="Synthetic question", answer=answer, quote=quote)
    return DecisionClient().decide(body)["grounded"].value


@pytest.mark.parametrize(
    ("answer", "quote"),
    [
        ("green", "The plant is green."),
        # Case, spacing and punctuation are not part of the literal wording.
        ("Article 21", "article  21 protects life."),
        ("not supported", "It is not\nsupported here."),
        ("well-known", "A well known example."),
    ],
)
def test_grounded_literal_match_whole_words(answer, quote):
    assert grounded(answer, quote) == "literal match"


@pytest.mark.parametrize(
    ("answer", "quote"),
    [
        # A substring inside a longer word or number is not support.
        ("art", "The party met."),
        ("21", "210 days passed."),
        ("3.5", "Growth was 3.50 percent."),
        # Same words out of order, or split by other words, are not literal.
        ("court review", "Review by the court."),
        ("court review", "Court ordered a review."),
    ],
)
def test_grounded_no_literal_match(answer, quote):
    assert grounded(answer, quote) == "no literal match"


@pytest.mark.parametrize(
    ("answer", "quote"),
    [
        ("", "The plant is green."),
        ("green", ""),
        # Nothing word-like to compare: abstain instead of guessing.
        ("—", "A — B."),
    ],
)
def test_grounded_unsure_without_comparable_words(answer, quote):
    assert grounded(answer, quote) == "unsure"


@pytest.mark.parametrize(
    ("answer", "quote"),
    [
        ("कल", "काल"),
        ("कला", "कली"),
        ("supported", "This claim is not supported."),
        ("legal", "It isn't legal."),
        ("मान्य", "यह मान्य नहीं है।"),
        ("21", "21.5 percent"),
    ],
)
def test_distinct_or_negated_text_is_not_support(answer, quote):
    assert grounded(answer, quote) != "literal match"


def test_unicode_equivalents_and_explicit_negative_phrases_match():
    assert grounded("café", "The cafe\u0301 opened.") == "literal match"
    assert grounded("मान्य नहीं", "यह मान्य नहीं है।") == "literal match"


@pytest.mark.parametrize("quote", ["21,000 units", "21,00,000 units", "-21 units", "−21 units", ".21 units"])
def test_numeric_fragments_do_not_ground_an_amount(quote):
    assert grounded("21", quote) != "literal match"
    assert grounded(quote, quote) == "literal match"
