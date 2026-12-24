"""WU-P10-003a: independent exact arithmetic checks for original CSAT-style fixtures."""

import re
from fractions import Fraction

import pytest


def reference(prompt):
    numbers = list(map(int, re.findall(r"\d+", prompt)))
    if "price" in prompt:
        original, percentage = numbers
        return Fraction(original * (100 + (percentage if "rises" in prompt else -percentage)), 100), "INR"
    if "ratio" in prompt:
        red, blue, total = numbers
        return Fraction(total * red, red + blue), "labels"
    if "pump" in prompt.lower():
        one, two = numbers
        return 1 / (Fraction(1, one) + Fraction(1, two)), "hours"
    assert "arithmetic mean" in prompt
    return Fraction(sum(numbers), len(numbers)), "pages per day"


@pytest.mark.parametrize("topic", ["percentages", "ratios", "work", "averages", "mixed"])
def test_fixed_seeds_have_exact_unique_choices_and_no_duplicated_stems(topic):
    from jarvis.csat.generator import generate_set

    for seed in range(70):
        items = generate_set(seed, topic, 10)
        assert len(items) == 10 and len({q.prompt for q in items}) == 10
        assert items == generate_set(seed, topic, 10)
        if topic != "mixed":
            assert all(q.topic == topic for q in items)
        else:
            assert {q.topic for q in items} == {"percentages", "ratios", "work", "averages"}
        for q in items:
            expected, unit = reference(q.prompt)
            assert len(q.options) == 4 and len(set(q.options)) == 4
            parsed = []
            for option in q.options:
                num, option_unit = option.split(" ", 1)
                assert option_unit == unit and Fraction(num) > 0
                parsed.append(Fraction(num))
            assert len(set(parsed)) == 4
            assert parsed.count(expected) == 1
            assert parsed["abcd".index(q.correct_choice)] == expected
            assert q.worked_steps and q.options["abcd".index(q.correct_choice)] in q.worked_steps[-1]
