"""Personal practice counts using current accepted syllabus tags, never new grades."""

from __future__ import annotations

import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from statistics import median

from jarvis.pyq.practice import PROBABILITIES, scoped_receipts

_OUTCOMES = ("correct", "incorrect", "old_revision", "unscored", "expired", "skipped", "stale", "invalid")
_MISTAKES = ("conceptual", "revision", "silly", "over_elimination")


@dataclass
class _Counts:
    outcomes: Counter[str] = field(default_factory=Counter)
    mistakes: Counter[str] = field(default_factory=Counter)
    eligible_elapsed: list[int] = field(default_factory=list)

    def add(self, row: sqlite3.Row, state: str) -> None:
        self.outcomes[state] += 1
        if state in ("correct", "incorrect"):
            self.eligible_elapsed.append(row["elapsed_seconds"])
        if state == "incorrect" and row["mistake_type"] in _MISTAKES:
            self.mistakes[row["mistake_type"]] += 1

    def result(self) -> dict:
        eligible = self.outcomes["correct"] + self.outcomes["incorrect"]
        return {
            "completed": self.outcomes.total(),
            "eligible": eligible,
            **{o: self.outcomes[o] for o in _OUTCOMES},
            "unclassified_incorrect": self.outcomes["incorrect"] - self.mistakes.total(),
            "mistakes": {m: self.mistakes[m] for m in _MISTAKES},
            "accuracy_pct": round(100 * self.outcomes["correct"] / eligible) if eligible else None,
            "median_elapsed_seconds": median(self.eligible_elapsed) if eligible else None,
        }


@dataclass
class _Calibration:
    eligible: int = 0
    errors_squared: int = 0
    attempts: Counter[int] = field(default_factory=Counter)
    correct: Counter[int] = field(default_factory=Counter)

    def add(self, confidence: int | None, correct: bool) -> None:
        self.eligible += 1
        if confidence not in PROBABILITIES:
            return
        self.attempts[confidence] += 1
        self.correct[confidence] += correct
        self.errors_squared += (confidence - (100 if correct else 0)) ** 2

    def result(self) -> dict:
        observed = self.attempts.total()
        return {
            "eligible": self.eligible,
            "with_confidence": observed,
            "missing": self.eligible - observed,
            "brier": round(self.errors_squared / (10000 * observed), 4) if observed else None,
            "bins": [
                {
                    "confidence_pct": p,
                    "attempts": self.attempts[p],
                    "correct": self.correct[p],
                    "observed_accuracy_pct": (
                        round(100 * self.correct[p] / self.attempts[p]) if self.attempts[p] else None
                    ),
                }
                for p in PROBABILITIES
            ],
        }


def practice_insights(conn: sqlite3.Connection) -> dict:
    overall = _Counts()
    groups: dict[str | None, tuple[str, _Counts]] = {}
    seen: set[tuple[str, str]] = set()
    first = _Calibration()
    repeats = _Calibration()
    for row, q, state in scoped_receipts(conn, include_confidence=True):
        overall.add(row, state)
        if state in ("correct", "incorrect"):
            key = (row["pyq_id"], row["revision"])
            cohort = repeats if key in seen else first
            seen.add(key)
            cohort.add(row["confidence_pct"], state == "correct")
        tags = {t["node_id"]: t["title"] for t in q["tags"] if t["status"] == "accepted"}
        topics: list[tuple[str | None, str]] = list(tags.items()) or [(None, "No accepted topic")]
        for node_id, title in topics:
            if node_id not in groups:
                groups[node_id] = (title, _Counts())
            groups[node_id][1].add(row, state)
    ordered = sorted(groups.items(), key=lambda item: (item[0] is None, item[1][0].casefold(), item[0] or ""))
    return {
        "overall": overall.result(),
        "calibration": {"first": first.result(), "repeats": repeats.result()},
        "topics": [
            {"node_id": nid, "title": title, "counts": counts.result()} for nid, (title, counts) in ordered
        ],
    }
