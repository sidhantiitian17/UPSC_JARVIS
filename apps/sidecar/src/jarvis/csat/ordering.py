"""Original finite ordering puzzles with positive, independently checkable clues."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations, permutations
from random import Random

_NAMES = (
    "Arun",
    "Bela",
    "Chitra",
    "Dev",
    "Farah",
    "Gopal",
    "Hema",
    "Ishan",
    "Jaya",
    "Kiran",
    "Leela",
    "Mira",
)
_PHRASES = ("is earlier than", "is immediately before", "is exactly two positions before")
_POSITIONS = tuple(range(5))
_ORDERS = tuple(permutations(_POSITIONS))
_INDICES = tuple(tuple(order.index(person) for person in _POSITIONS) for order in _ORDERS)
_ALL = (1 << len(_ORDERS)) - 1
_OPTION_GROUPS = tuple(combinations(_POSITIONS, 4))
_Clue = tuple[int, int, int]
_Target = tuple[int, tuple[int, ...]]
_Template = tuple[tuple[_Clue, ...], tuple[_Target, ...]]


@dataclass(frozen=True)
class Puzzle:
    prompt: str
    options: tuple[str, ...]
    answer_index: int
    worked_steps: tuple[str, ...]


def _masks() -> tuple[dict[_Clue, int], tuple[tuple[int, ...], ...]]:
    clues: dict[_Clue, int] = {}
    positions = [[0] * 5 for _ in _POSITIONS]
    for index, by_person in enumerate(_INDICES):
        bit = 1 << index
        for person, a_pos in enumerate(by_person):
            positions[person][a_pos] |= bit
            for other, b_pos in enumerate(by_person):
                delta = b_pos - a_pos
                if delta <= 0:
                    continue
                for relation in (0, delta) if delta in (1, 2) else (0,):
                    key = (person, other, relation)
                    clues[key] = clues.get(key, 0) | bit
    return clues, tuple(map(tuple, positions))


_CLUE_MASK, _POSITION_MASKS = _masks()


def _combine(masks: list[int]) -> int:
    matched = _ALL
    for mask in masks:
        matched &= mask
    return matched


@lru_cache(maxsize=1)
def _templates() -> tuple[_Template, ...]:
    """Prevalidate against the canonical order; names are assigned randomly only after validation."""
    # the canonical order is (0, 1, 2, 3, 4), at index 0
    canonical = 1
    pool = [clue for clue, mask in _CLUE_MASK.items() if mask & canonical]
    templates = []
    for clues in combinations(pool, 4):
        masks = [_CLUE_MASK[clue] for clue in clues]
        if _combine(masks) != canonical:
            continue
        without_clue = [_combine(masks[:i] + masks[i + 1 :]) for i in range(len(masks))]
        if canonical in without_clue:
            continue
        targets = tuple(
            (person, group)
            for person in _POSITIONS
            for group in _OPTION_GROUPS
            if person in group
            and sum(
                any(p != person and (_POSITION_MASKS[person][p] & alternative) for p in group)
                for alternative in without_clue
            )
            >= 2
        )
        if targets:
            templates.append((clues, targets))
    return tuple(templates)


def make_ordering(rng: Random) -> Puzzle:
    template, targets = rng.choice(_templates())
    person, group = rng.choice(targets)
    clues = list(template)
    rng.shuffle(clues)
    masks = [_CLUE_MASK[clue] for clue in clues]
    names = rng.sample(_NAMES, len(_POSITIONS))
    prompt = [
        "Five readers occupy positions 1 to 5 in an unknown left-to-right order: "
        f"{', '.join(sorted(names))}.",
        *[
            f"{i}. {names[left]} {_PHRASES[relation]} {names[right]}."
            for i, (left, right, relation) in enumerate(clues, 1)
        ],
        f"What is {names[person]}'s position?",
    ]
    choices = list(group)
    rng.shuffle(choices)
    return Puzzle(
        prompt="\n".join(prompt),
        options=tuple(f"Position {pos + 1}" for pos in choices),
        answer_index=choices.index(person),
        worked_steps=(
            f"Start with all {len(_ORDERS)} orders of the five readers.",
            *[
                f"After clues 1–{i}: {_combine(masks[:i]).bit_count()} possible orders."
                for i in range(1, len(masks) + 1)
            ],
            f"The only order from left to right is {' → '.join(names)}.",
            f"Answer: {names[person]} is in position {person + 1}.",
        ),
    )
