"""Local, process-only practice sessions. Nothing is persisted or rated in the study database."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from secrets import randbits
from threading import Lock
from time import monotonic
from uuid import uuid4

from jarvis.csat.generator import CHOICES, Question, generate_set

TTL_SECONDS = 45 * 60
MAX_SESSIONS = 16
HISTORY_NOTE = (
    "Local session practice history only — kept in memory until the app restarts, "
    "and never official UPSC marks."
)


@dataclass
class _Session:
    session_id: str
    topic: str
    questions: list[Question]
    expires: float
    receipts: dict[int, dict] = field(default_factory=dict)

    def view(self, now: float) -> dict:
        return {
            "session_id": self.session_id,
            "topic": self.topic,
            "size": len(self.questions),
            "seconds_until_expiry": max(0, int(self.expires - now)),
            "items": [
                {
                    "position": position,
                    "topic": q.topic,
                    "prompt": q.prompt,
                    "options": q.options,
                    "answered": position in self.receipts,
                }
                for position, q in enumerate(self.questions, 1)
            ],
        }

    def summary(self) -> dict:
        answered = len(self.receipts)
        correct = sum(1 for r in self.receipts.values() if r["outcome"] == "correct")
        incorrect = answered - correct
        return {
            "session_id": self.session_id,
            "topic": self.topic,
            "size": len(self.questions),
            "answered": answered,
            "correct": correct,
            "incorrect": incorrect,
            "accuracy_pct": round(100 * correct / answered) if answered else None,
            "completed": answered == len(self.questions),
        }


class SessionStore:
    def __init__(
        self, *, clock: Callable[[], float] = monotonic, seed_source: Callable[[], int] = lambda: randbits(64)
    ) -> None:
        self._clock = clock
        self._seed_source = seed_source
        self._items: dict[str, _Session] = {}
        self._lock = Lock()

    def _prune(self, now: float) -> None:
        for sid in [sid for sid, item in self._items.items() if now >= item.expires]:
            del self._items[sid]

    def _latest(self) -> _Session | None:
        return self._items[next(reversed(self._items))] if self._items else None

    def start(self, topic: str, size: int) -> dict:
        with self._lock:
            now = self._clock()
            self._prune(now)
            prior = self._latest()
            if (
                prior is not None
                and prior.topic == topic
                and len(prior.questions) == size
                and len(prior.receipts) < size
            ):
                return prior.view(now)
            qs = generate_set(self._seed_source(), topic, size)
            if len(self._items) >= MAX_SESSIONS:
                del self._items[next(iter(self._items))]
            sid = str(uuid4())
            item = _Session(sid, topic, qs, now + TTL_SECONDS)
            self._items[sid] = item
            return item.view(now)

    def current(self) -> dict | None:
        with self._lock:
            now = self._clock()
            self._prune(now)
            item = self._latest()
            return None if item is None else item.view(now)

    def view(self, sid: str) -> dict:
        with self._lock:
            now = self._clock()
            self._prune(now)
            return self._items[sid].view(now)

    def submit(self, sid: str, position: int, choice: str) -> dict:
        with self._lock:
            self._prune(self._clock())
            session = self._items[sid]
            if choice not in CHOICES or not 1 <= position <= len(session.questions):
                raise ValueError("Choose one listed option for a question in this set.")
            if position not in session.receipts:
                item = session.questions[position - 1]
                session.receipts[position] = {
                    "session_id": sid,
                    "position": position,
                    "choice": choice,
                    "correct_choice": item.correct_choice,
                    "outcome": "correct" if choice == item.correct_choice else "incorrect",
                    "worked_steps": item.worked_steps,
                }
            return dict(session.receipts[position])

    def receipt(self, sid: str, position: int) -> dict:
        with self._lock:
            self._prune(self._clock())
            return dict(self._items[sid].receipts[position])

    def history(self) -> dict:
        with self._lock:
            now = self._clock()
            self._prune(now)
            entries = [item.summary() for item in reversed(self._items.values()) if item.receipts]
            totals: dict[str, dict[str, int]] = defaultdict(lambda: {"sets": 0, "answered": 0, "correct": 0})
            for entry in entries:
                bucket = totals[entry["topic"]]
                bucket["sets"] += 1
                bucket["answered"] += entry["answered"]
                bucket["correct"] += entry["correct"]
            by_topic = [
                {
                    "topic": topic,
                    "sets": agg["sets"],
                    "answered": agg["answered"],
                    "correct": agg["correct"],
                    "accuracy_pct": (
                        round(100 * agg["correct"] / agg["answered"]) if agg["answered"] else None
                    ),
                }
                for topic, agg in sorted(totals.items())
            ]
            return {
                "entries": entries,
                "by_topic": by_topic,
                "note": HISTORY_NOTE,
            }
