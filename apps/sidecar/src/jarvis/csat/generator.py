"""Original, deterministic numeracy, reasoning, reading, and DI templates with exact arithmetic."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from fractions import Fraction
from random import Random

from jarvis.csat.data_interpretation import make_data_interpretation
from jarvis.csat.ordering import make_ordering
from jarvis.csat.reading import sample_reading
from jarvis.csat.reasoning import make_number_series, make_syllogism

CHOICES = ("a", "b", "c", "d")
TOPICS = ("percentages", "ratios", "work", "averages")
EXTENDED_TOPICS = ("ordering", "reading", "syllogisms", "number_series", "data_interpretation")
SIZES = (5, 10)


@dataclass(frozen=True)
class Question:
    topic: str
    prompt: str
    options: tuple[str, ...]
    correct_choice: str
    worked_steps: tuple[str, ...]


@dataclass(frozen=True)
class _Exercise:
    prompt: str
    value: Fraction
    unit: str
    steps: tuple[str, ...]


def _percentages(rng: Random) -> _Exercise:
    original = rng.randrange(4, 70) * 20
    rate = rng.choice((10, 15, 20, 25, 30, 35, 40, 50))
    increase = rng.choice((True, False))
    after = 100 + (rate if increase else -rate)
    word = "rises" if increase else "falls"
    direction = "Add" if increase else "Subtract"
    return _Exercise(
        f"A price of {original} INR {word} by {rate}%. What is the new price?",
        Fraction(original * after, 100),
        "INR",
        (
            "Treat the original price as 100%.",
            f"{direction} {rate} percentage points to get {after}% of the original.",
            f"Multiply {original} by {after}/100.",
        ),
    )


def _ratios(rng: Random) -> _Exercise:
    red, blue = rng.sample(range(1, 9), 2)
    scale = rng.randrange(2, 31)
    total = (red + blue) * scale
    return _Exercise(
        f"The ratio of red to blue labels is {red}:{blue}. "
        f"There are {total} labels in all. How many are red?",
        Fraction(red * scale),
        "labels",
        (
            f"The total number of ratio parts is {red} + {blue} = {red + blue}.",
            f"One part is {total} ÷ {red + blue} = {scale} labels.",
            f"Red takes {red} parts, so multiply {red} by {scale}.",
        ),
    )


def _work(rng: Random) -> _Exercise:
    first, second = rng.sample(range(2, 17), 2)
    rate = Fraction(1, first) + Fraction(1, second)
    return _Exercise(
        f"Pump A fills one tank alone in {first} hours. Pump B fills it alone in {second} hours. "
        "At those constant rates together, how many hours do they take to fill one empty tank?",
        1 / rate,
        "hours",
        (
            f"Pump A fills 1/{first} of a tank per hour; pump B fills 1/{second}.",
            f"Add the rates: 1/{first} + 1/{second} = {rate} tanks per hour.",
            f"Time for one tank is 1 ÷ ({rate}) hours.",
        ),
    )


def _averages(rng: Random) -> _Exercise:
    counts = [rng.randrange(4, 71) for _ in range(4)]
    total = sum(counts)
    return _Exercise(
        f"Over four days a reader reads {counts[0]}, {counts[1]}, {counts[2]} and {counts[3]} pages. "
        "What is the arithmetic mean in pages per day?",
        Fraction(total, len(counts)),
        "pages per day",
        (
            f"Add the four daily counts: {' + '.join(map(str, counts))} = {total}.",
            f"Divide the total by {len(counts)} days.",
        ),
    )


_BUILDERS: dict[str, Callable[[Random], _Exercise]] = {
    "percentages": _percentages,
    "ratios": _ratios,
    "work": _work,
    "averages": _averages,
}


def _question(rng: Random, topic: str, exercise: _Exercise) -> Question:
    answer = exercise.value
    step = Fraction(max(1, int(answer) // 8)) if answer.denominator == 1 else Fraction(1, 2)
    alternatives = [answer + step * shift for shift in (-3, -2, -1, 1, 2, 3, 4) if answer + step * shift > 0]
    values = [answer, *rng.sample(alternatives, 3)]
    rng.shuffle(values)
    options = tuple(f"{v} {exercise.unit}" for v in values)
    correct = CHOICES[values.index(answer)]
    return Question(
        topic, exercise.prompt, options, correct, (*exercise.steps, f"Answer: {answer} {exercise.unit}.")
    )


def generate_set(seed: int, topic: str, size: int) -> list[Question]:
    if size not in SIZES or topic not in (*TOPICS, "mixed", *EXTENDED_TOPICS):
        raise ValueError("Choose 5 or 10 original exercises and an available practice topic.")
    rng = Random(seed)
    if topic == "reading":
        result = []
        for passage in sample_reading(rng, size):
            options = [passage.correct, *passage.distractors]
            rng.shuffle(options)
            result.append(
                Question(
                    topic,
                    f"{passage.title}\n{passage.context} {passage.evidence}\n\n{passage.question}",
                    tuple(options),
                    CHOICES[options.index(passage.correct)],
                    (
                        f'Passage evidence: "{passage.evidence}"',
                        passage.explanation,
                        f"Answer: {passage.correct}.",
                    ),
                )
            )
        return result
    schedule = list(TOPICS if topic == "mixed" else (topic,))
    rng.shuffle(schedule)
    result: list[Question] = []
    seen: set[str] = set()
    for i in range(size):
        current = schedule[i % len(schedule)]
        for _ in range(64):
            if current == "ordering":
                puzzle = make_ordering(rng)
                question = Question(
                    current, puzzle.prompt, puzzle.options, CHOICES[puzzle.answer_index], puzzle.worked_steps
                )
            elif current == "syllogisms":
                puzzle = make_syllogism(rng)
                question = Question(
                    current, puzzle.prompt, puzzle.options, CHOICES[puzzle.answer_index], puzzle.worked_steps
                )
            elif current == "number_series":
                puzzle = make_number_series(rng)
                question = Question(
                    current, puzzle.prompt, puzzle.options, CHOICES[puzzle.answer_index], puzzle.worked_steps
                )
            elif current == "data_interpretation":
                puzzle = make_data_interpretation(rng)
                question = Question(
                    current, puzzle.prompt, puzzle.options, CHOICES[puzzle.answer_index], puzzle.worked_steps
                )
            else:
                exercise = _BUILDERS[current](rng)
                if exercise.prompt in seen:
                    continue
                question = _question(rng, current, exercise)
            if question.prompt in seen:
                continue
            seen.add(question.prompt)
            result.append(question)
            break
        else:
            raise ValueError("Could not make a distinct set. Start a fresh set.")
    return result
