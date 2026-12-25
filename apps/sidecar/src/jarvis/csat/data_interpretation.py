"""Original deterministic table-based CSAT data interpretation exercises."""

from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from math import gcd
from random import Random

_REGIONS = (
    ("North Ward", "South Ward", "East Ward", "West Ward"),
    ("Depot A", "Depot B", "Depot C", "Depot D"),
    ("Branch 1", "Branch 2", "Branch 3", "Branch 4"),
    ("Zone P", "Zone Q", "Zone R", "Zone S"),
)

_METRICS = (
    ("Books issued", "2024", "2025", "books"),
    ("Solar units generated", "Q1", "Q2", "units"),
    ("Water tankers supplied", "May", "June", "tankers"),
    ("Parcels sorted", "Week 1", "Week 2", "parcels"),
)


@dataclass(frozen=True)
class DiPuzzle:
    prompt: str
    options: tuple[str, ...]
    answer_index: int
    worked_steps: tuple[str, ...]


def _format_table(title: str, col1: str, col2: str, rows: list[tuple[str, int, int]]) -> str:
    header = f"{title}\nRow | {col1} | {col2}\n---|---|---"
    body = "\n".join(f"{name} | {v1} | {v2}" for name, v1, v2 in rows)
    return f"{header}\n{body}"


def _fraction_options(rng: Random, answer: Fraction, suffix: str) -> tuple[tuple[str, ...], int]:
    step = Fraction(max(1, int(answer) // 6)) if answer.denominator == 1 else Fraction(1, 2)
    candidates = [
        answer + step * shift for shift in (-3, -2, -1, 1, 2, 3, 4) if answer + step * shift > 0
    ]
    values = [answer, *rng.sample(candidates, 3)]
    rng.shuffle(values)
    options = tuple(f"{v}{suffix}" for v in values)
    return options, values.index(answer)


def make_data_interpretation(rng: Random) -> DiPuzzle:
    region_names = rng.choice(_REGIONS)
    title, col1, col2, unit = rng.choice(_METRICS)
    kind = rng.choice(("pct_change", "average", "ratio", "share"))

    if kind == "pct_change":
        # Pick clean base so percentage change is an exact integer
        target_idx = rng.randrange(4)
        pct = rng.choice((10, 15, 20, 25, 30, 40, 50))
        increase = rng.choice((True, False))
        rows = []
        for i, name in enumerate(region_names):
            v1 = rng.randrange(4, 21) * 20
            if i == target_idx:
                v2 = v1 * (100 + pct) // 100 if increase else v1 * (100 - pct) // 100
            else:
                v2 = rng.randrange(4, 25) * 20
            rows.append((name, v1, v2))
        t_name, v1, v2 = rows[target_idx]
        word = "increase" if increase else "decrease"
        diff = abs(v2 - v1)
        ans = Fraction(diff * 100, v1)
        options, idx = _fraction_options(rng, ans, "%")
        table = _format_table(title, col1, col2, rows)
        prompt = f"{table}\n\nWhat is the percentage {word} for {t_name} from {col1} to {col2}?"
        steps = (
            f"Read {t_name}: {col1} = {v1} {unit}, {col2} = {v2} {unit}.",
            f"Change = |{v2} - {v1}| = {diff} {unit}.",
            f"Percentage {word} = ({diff} ÷ {v1}) × 100 = {ans}%.",
            f"Answer: {ans}%.",
        )
        return DiPuzzle(prompt, options, idx, steps)

    if kind == "average":
        rows = [(name, rng.randrange(12, 80) * 5, rng.randrange(12, 80) * 5) for name in region_names]
        use_col2 = rng.choice((False, True))
        col_label = col2 if use_col2 else col1
        vals = [r[2] if use_col2 else r[1] for r in rows]
        total = sum(vals)
        ans = Fraction(total, 4)
        options, idx = _fraction_options(rng, ans, f" {unit}")
        table = _format_table(title, col1, col2, rows)
        prompt = f"{table}\n\nWhat is the average {title.lower()} across all four rows in {col_label}?"
        steps = (
            f"Sum the {col_label} values: {' + '.join(map(str, vals))} = {total} {unit}.",
            f"Divide by 4 rows: {total} ÷ 4 = {ans} {unit}.",
            f"Answer: {ans} {unit}.",
        )
        return DiPuzzle(prompt, options, idx, steps)

    if kind == "ratio":
        # Construct clean column totals with a non-trivial simplified ratio
        rows = [(name, rng.randrange(5, 25) * 10, rng.randrange(5, 25) * 10) for name in region_names]
        t1 = sum(r[1] for r in rows)
        t2 = sum(r[2] for r in rows)
        if t1 == t2:
            r0 = rows[0]
            rows[0] = (r0[0], r0[1] + 20, r0[2])
            t1 += 20
        g = gcd(t1, t2)
        p, q = t1 // g, t2 // g
        answer_str = f"{p}:{q}"
        distractor_pairs = [
            f"{q}:{p}",
            f"{p + 1}:{q}",
            f"{p}:{q + 1}",
            f"{p + 1}:{q + 1}",
            f"{max(1, p - 1)}:{q}",
        ]
        unique_distractors = [d for d in dict.fromkeys(distractor_pairs) if d != answer_str]
        opts = [answer_str, *rng.sample(unique_distractors, 3)]
        rng.shuffle(opts)
        table = _format_table(title, col1, col2, rows)
        prompt = f"{table}\n\nWhat is the simplified ratio of total {col1} to total {col2}?"
        steps = (
            f"Total for {col1} = {' + '.join(str(r[1]) for r in rows)} = {t1}.",
            f"Total for {col2} = {' + '.join(str(r[2]) for r in rows)} = {t2}.",
            f"Divide both by GCD({t1}, {t2}) = {g} to get {p}:{q}.",
            f"Answer: {answer_str}.",
        )
        return DiPuzzle(prompt, tuple(opts), opts.index(answer_str), steps)

    # kind == "share": percentage share of one row in column total (clean denominator)
    parts = [rng.randrange(2, 9) for _ in range(4)]
    total_parts = sum(parts)
    # Adjust last part so total_parts divides 100 cleanly (20 or 25)
    target_sum = 20 if total_parts < 20 else 25
    while sum(parts) < target_sum:
        parts[rng.randrange(4)] += 1
    while sum(parts) > target_sum:
        i = rng.randrange(4)
        if parts[i] > 1:
            parts[i] -= 1
    scale = rng.randrange(2, 12) * 5
    col1_vals = [p * scale for p in parts]
    rows = [(name, col1_vals[i], rng.randrange(10, 60) * 5) for i, name in enumerate(region_names)]
    pick = rng.randrange(4)
    t_name = rows[pick][0]
    val = rows[pick][1]
    total = sum(col1_vals)
    ans = Fraction(val * 100, total)
    options, idx = _fraction_options(rng, ans, "%")
    table = _format_table(title, col1, col2, rows)
    prompt = f"{table}\n\nWhat percentage of the {col1} total is accounted for by {t_name}?"
    steps = (
        f"Total for {col1} = {' + '.join(map(str, col1_vals))} = {total} {unit}.",
        f"{t_name} contributes {val} {unit}.",
        f"Share = ({val} ÷ {total}) × 100 = {ans}%.",
        f"Answer: {ans}%.",
    )
    return DiPuzzle(prompt, options, idx, steps)
