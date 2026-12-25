"""Original deterministic CSAT reasoning puzzles: syllogisms and number series."""

from __future__ import annotations

from dataclasses import dataclass
from random import Random

SYLLOGISM_OPTIONS = (
    "Only conclusion I follows",
    "Only conclusion II follows",
    "Both conclusions I and II follow",
    "Neither conclusion I nor conclusion II follows",
)

_TERMS = (
    "lanterns",
    "compasses",
    "charts",
    "journals",
    "beacons",
    "satchels",
    "clocks",
    "bridges",
    "canals",
    "towers",
    "folios",
    "medals",
    "seals",
    "scrolls",
    "mirrors",
    "anchors",
    "banners",
    "tokens",
)


@dataclass(frozen=True)
class ReasoningPuzzle:
    prompt: str
    options: tuple[str, ...]
    answer_index: int
    worked_steps: tuple[str, ...]


def _stmt_text(kind: str, left: str, right: str) -> str:
    if kind == "all":
        return f"All {left} are {right}."
    if kind == "no":
        return f"No {left} are {right}."
    if kind == "some":
        return f"Some {left} are {right}."
    raise ValueError(f"Unknown statement kind: {kind}")


def _holds(kind: str, left: set[int], right: set[int]) -> bool:
    if kind == "all":
        return left.issubset(right)
    if kind == "no":
        return left.isdisjoint(right)
    if kind == "some":
        return bool(left & right)
    raise ValueError(f"Unknown statement kind: {kind}")


def _entails(
    s1: tuple[str, int, int],
    s2: tuple[str, int, int],
    conc: tuple[str, int, int],
) -> bool:
    """Exact finite-model entailment check over all 8 Venn regions with non-empty terms."""
    for mask in range(1, 256):
        regions = [r for r in range(8) if (mask >> r) & 1]
        sets = (
            {r for r in regions if r & 1},
            {r for r in regions if r & 2},
            {r for r in regions if r & 4},
        )
        if not all(sets):
            continue
        if _holds(s1[0], sets[s1[1]], sets[s1[2]]) and _holds(s2[0], sets[s2[1]], sets[s2[2]]):
            if not _holds(conc[0], sets[conc[1]], sets[conc[2]]):
                return False
    return True


# Premise & conclusion templates indexed by term positions (0=A, 1=B, 2=C).
# Balanced across all four CSAT syllogism outcomes.
_SYLLOGISM_TEMPLATES: tuple[
    tuple[
        tuple[str, int, int],
        tuple[str, int, int],
        tuple[str, int, int],
        tuple[str, int, int],
        str,
    ],
    ...,
] = (
    # Only I follows: All A are B, All B are C -> I: All A are C (T), II: All C are A (F)
    (
        ("all", 0, 1),
        ("all", 1, 2),
        ("all", 0, 2),
        ("all", 2, 0),
        "Transitivity gives All A are C, while C may contain elements outside A.",
    ),
    # Only I follows: All A are B, No B are C -> I: No A are C (T), II: Some C are B (F)
    (
        ("all", 0, 1),
        ("no", 1, 2),
        ("no", 0, 2),
        ("some", 2, 1),
        "Since A lies inside B and B is disjoint from C, A is disjoint from C.",
    ),
    # Only II follows: All A are B, All B are C -> I: All C are B (F), II: Some C are A (T)
    (
        ("all", 0, 1),
        ("all", 1, 2),
        ("all", 2, 1),
        ("some", 2, 0),
        "Every A is in C (and A is non-empty), so Some C are A, whereas C need not be inside B.",
    ),
    # Only II follows: Some A are B, All B are C -> I: All A are C (F), II: Some A are C (T)
    (
        ("some", 0, 1),
        ("all", 1, 2),
        ("all", 0, 2),
        ("some", 0, 2),
        "The shared A-B members must lie in C, guaranteeing Some A are C, not All A are C.",
    ),
    # Both I and II follow: All A are B, All B are C -> I: All A are C (T), II: Some C are A (T)
    (
        ("all", 0, 1),
        ("all", 1, 2),
        ("all", 0, 2),
        ("some", 2, 0),
        "All A are inside C, so both All A are C and its non-empty converse Some C are A hold.",
    ),
    # Both I and II follow: All A are B, No B are C -> I: No A are C (T), II: No C are A (T)
    (
        ("all", 0, 1),
        ("no", 1, 2),
        ("no", 0, 2),
        ("no", 2, 0),
        "A is a subset of B and B is disjoint from C, so A and C are mutually disjoint.",
    ),
    # Neither follows: Some A are B, Some B are C -> I: Some A are C (F), II: No A are C (F)
    (
        ("some", 0, 1),
        ("some", 1, 2),
        ("some", 0, 2),
        ("no", 0, 2),
        "Two partial overlaps through B leave A and C free to overlap or stay separate.",
    ),
    # Neither follows: All A are B, Some B are C -> I: Some A are C (F), II: All A are C (F)
    (
        ("all", 0, 1),
        ("some", 1, 2),
        ("some", 0, 2),
        ("all", 0, 2),
        "The B-C overlap can sit completely outside A, so neither conclusion is forced.",
    ),
)


def make_syllogism(rng: Random) -> ReasoningPuzzle:
    a, b, c = rng.sample(_TERMS, 3)
    names = (a, b, c)
    s1, s2, c1, c2, summary = rng.choice(_SYLLOGISM_TEMPLATES)
    s1_txt = _stmt_text(s1[0], names[s1[1]], names[s1[2]])
    s2_txt = _stmt_text(s2[0], names[s2[1]], names[s2[2]])
    c1_txt = _stmt_text(c1[0], names[c1[1]], names[c1[2]])
    c2_txt = _stmt_text(c2[0], names[c2[1]], names[c2[2]])

    f1 = _entails(s1, s2, c1)
    f2 = _entails(s1, s2, c2)
    if f1 and f2:
        idx = 2
    elif f1:
        idx = 0
    elif f2:
        idx = 1
    else:
        idx = 3

    prompt = (
        "Statements:\n"
        f"1. {s1_txt}\n"
        f"2. {s2_txt}\n\n"
        "Conclusions:\n"
        f"I. {c1_txt}\n"
        f"II. {c2_txt}\n\n"
        "Assuming the statements are true, which conclusion(s) logically follow?"
    )
    steps = (
        f"Premises: {s1_txt} {s2_txt}",
        f"Conclusion I ({c1_txt}): "
        f"{'follows in all valid diagrams' if f1 else 'fails in a valid counterexample diagram'}.",
        f"Conclusion II ({c2_txt}): "
        f"{'follows in all valid diagrams' if f2 else 'fails in a valid counterexample diagram'}.",
        summary.replace(" A ", f" {a} ").replace(" B ", f" {b} ").replace(" C ", f" {c} "),
        f"Answer: {SYLLOGISM_OPTIONS[idx]}.",
    )
    return ReasoningPuzzle(prompt, SYLLOGISM_OPTIONS, idx, steps)


def _series_options(rng: Random, answer: int, step_hint: int) -> tuple[tuple[str, ...], int]:
    delta = max(2, abs(step_hint))
    candidates = [
        answer + shift
        for shift in (-2 * delta, -delta, -3, -2, -1, 1, 2, 3, delta, 2 * delta)
        if answer + shift > 0 and answer + shift != answer
    ]
    unique = list(dict.fromkeys(candidates))
    distractors = rng.sample(unique, 3)
    values = [answer, *distractors]
    rng.shuffle(values)
    return tuple(str(v) for v in values), values.index(answer)


def make_number_series(rng: Random) -> ReasoningPuzzle:
    family = rng.choice(("arithmetic", "increasing_diff", "double_plus", "alternating"))
    if family == "arithmetic":
        start = rng.randrange(5, 45)
        diff = rng.randrange(4, 19)
        terms = [start + i * diff for i in range(6)]
        shown, answer = terms[:5], terms[5]
        steps = (
            f"Check consecutive differences: each step adds {diff}.",
            f"Add {diff} to the last term: {shown[-1]} + {diff} = {answer}.",
            f"Answer: {answer}.",
        )
        step_hint = diff
    elif family == "increasing_diff":
        start = rng.randrange(3, 30)
        base = rng.randrange(2, 9)
        inc = rng.randrange(2, 7)
        terms = [start]
        diffs = []
        for i in range(5):
            d = base + i * inc
            diffs.append(d)
            terms.append(terms[-1] + d)
        shown, answer = terms[:5], terms[5]
        steps = (
            f"Consecutive differences are {', '.join(map(str, diffs[:4]))} (increasing by {inc} each step).",
            f"Next difference is {diffs[3]} + {inc} = {diffs[4]}.",
            f"Add {diffs[4]} to {shown[-1]} to get {answer}.",
            f"Answer: {answer}.",
        )
        step_hint = diffs[4]
    elif family == "double_plus":
        start = rng.randrange(2, 11)
        offset = rng.choice((-2, -1, 1, 2, 3, 4))
        terms = [start]
        for _ in range(5):
            terms.append(terms[-1] * 2 + offset)
        shown, answer = terms[:5], terms[5]
        sign = f"+ {offset}" if offset > 0 else f"- {abs(offset)}"
        steps = (
            f"Each term follows the rule: next = 2 × previous {sign}.",
            f"Apply to {shown[-1]}: 2 × {shown[-1]} {sign} = {answer}.",
            f"Answer: {answer}.",
        )
        step_hint = max(4, abs(answer - shown[-1]) // 4)
    else:
        a0 = rng.randrange(6, 35)
        da = rng.randrange(3, 12)
        b0 = rng.randrange(40, 80)
        db = rng.randrange(2, 10)
        terms = [a0, b0, a0 + da, b0 - db, a0 + 2 * da, b0 - 2 * db, a0 + 3 * da]
        shown, answer = terms[:6], terms[6]
        steps = (
            f"Separate into odd positions ({shown[0]}, {shown[2]}, {shown[4]}) "
            f"and even positions ({shown[1]}, {shown[3]}, {shown[5]}).",
            f"Odd positions increase by {da} each time.",
            f"The 7th term is an odd position: {shown[4]} + {da} = {answer}.",
            f"Answer: {answer}.",
        )
        step_hint = da

    options, answer_idx = _series_options(rng, answer, step_hint)
    prompt = f"Find the missing number in the sequence:\n{', '.join(map(str, shown))}, ?"
    return ReasoningPuzzle(prompt, options, answer_idx, steps)
