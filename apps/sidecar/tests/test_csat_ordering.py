"""Independent printed-text verifier for WU-P10-003b original order puzzles."""

import re
from itertools import permutations

import pytest

from jarvis.csat.generator import generate_set


def parse_problem(text):
    lines = text.splitlines()
    names = re.fullmatch(
        r"Five readers occupy positions 1 to 5 in an unknown left-to-right order: (.+)\.", lines[0]
    )[1].split(", ")
    assert len(names) == len(set(names)) == 5
    relations = []
    for line in lines[1:-1]:
        left, phrase, right = re.fullmatch(
            r"\d+\. (\w+) (is earlier than|is immediately before|is exactly two positions before) (\w+)\.",
            line,
        ).groups()
        assert left != right and left in names and right in names
        relations.append((left, right, phrase))
    subject = re.fullmatch(r"What is (\w+)'s position\?", lines[-1])[1]
    assert len(relations) == 4 and subject in names
    return names, relations, subject


def satisfies(order, clue):
    left, right, relation = clue
    delta = order.index(right) - order.index(left)
    return {
        "is earlier than": delta > 0,
        "is immediately before": delta == 1,
        "is exactly two positions before": delta == 2,
    }[relation]


@pytest.mark.parametrize("batch", range(4))
def test_printed_ordering_puzzles_solve_uniquely_with_real_clue_dependencies(batch):
    for seed in range(batch * 60, (batch + 1) * 60):
        questions = generate_set(seed, "ordering", 10)
        assert questions == generate_set(seed, "ordering", 10)
        assert len(questions) == len({q.prompt for q in questions}) == 10

        for q in questions:
            assert q.topic == "ordering"
            names, clues, subject = parse_problem(q.prompt)
            candidates = list(permutations(names))
            stage_counts = []
            for clue in clues:
                candidates = [order for order in candidates if satisfies(order, clue)]
                stage_counts.append(len(candidates))
            assert len(candidates) == 1
            order = candidates[0]
            expected = order.index(subject) + 1
            positions = {int(re.fullmatch(r"Position ([1-5])", item)[1]) for item in q.options}
            assert len(positions) == 4
            assert q.options["abcd".index(q.correct_choice)] == f"Position {expected}"
            assert list(q.worked_steps) == [
                "Start with all 120 orders of the five readers.",
                *[
                    f"After clues 1–{index}: {count} possible orders."
                    for index, count in enumerate(stage_counts, 1)
                ],
                f"The only order from left to right is {' → '.join(order)}.",
                f"Answer: {subject} is in position {expected}.",
            ]

            dependencies = 0
            for omitted in range(len(clues)):
                possible = {
                    order.index(subject) + 1
                    for order in permutations(names)
                    if all(satisfies(order, c) for i, c in enumerate(clues) if i != omitted)
                }
                dependencies += bool((possible & positions) - {expected})
            assert dependencies >= 2


def test_ordering_set_does_not_drop_out_after_unlucky_clue_sampling():
    assert len(generate_set(1413, "ordering", 10)) == 10
