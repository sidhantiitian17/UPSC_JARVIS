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
