"""Bounded 21-coordinate FSRS-6 replay approximation, not the optional Torch optimizer."""

from __future__ import annotations

import hashlib
import json
import math
import secrets
import sqlite3
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from time import monotonic
from typing import Literal

from fsrs import Card, Rating, Scheduler
from fsrs.scheduler import DEFAULT_PARAMETERS, LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS
from pydantic import BaseModel, ConfigDict, Field, model_validator

from jarvis.review import calibration

MIN_TRAIN = 700
MIN_TEST = 300
MIN_OUTCOME = 30
MIN_CONTEXT = 25
MAX_EVENTS = 16
MAX_TRIALS = 43
MAX_SECONDS = 20
REGULARIZATION = 0.02
MARGIN = 0.001
ALGORITHM = "fsrs6-bounded-coordinate-replay-v1"
_PROCESS_NONCE = secrets.token_hex(32)


class FullAction(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["preview", "apply", "rollback"]
    receipt: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @model_validator(mode="after")
    def receipt_required(self):
        if (self.receipt is not None) != (self.action == "apply"):
            raise ValueError("Only apply requires the exact preview receipt.")
        return self


class FullView(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    active: bool = False
    reason: str = "Full-weight fit not active"
    parameters: list[float] | None = None
    receipt: str | None = None
    train_cards: int = 0
    heldout_cards: int = 0
    candidate_train_loss: float | None = None
    default_train_loss: float | None = None
    default_loss: float | None = None
    current_loss: float | None = None
    candidate_loss: float | None = None
    default_brier: float | None = None
    current_brier: float | None = None
    candidate_brier: float | None = None


class Stored(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    algorithm: Literal["fsrs6-bounded-coordinate-replay-v1"] = ALGORITHM
    fsrs_version: str
    default_digest: str
    view: FullView
    previous: str | None = None


@dataclass(frozen=True)
class History:
    card_id: int
    log_id: int
    events: tuple[tuple[datetime, int], ...]
    answered: datetime
    correct: int


def valid_parameters(values: object) -> bool:
    return (
        isinstance(values, (tuple, list))
        and len(values) == 21
        and all(
            type(v) in (int, float) and math.isfinite(v) and low <= v <= high
            for v, low, high in zip(values, LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS, strict=True)
        )
    )


def _better(v: FullView) -> bool:
    scores = (
        v.default_loss,
        v.current_loss,
        v.candidate_loss,
        v.default_brier,
        v.current_brier,
        v.candidate_brier,
        v.default_train_loss,
        v.candidate_train_loss,
    )
    if any(s is None or not math.isfinite(s) or s < 0 for s in scores):
        return False
    dl, cl, pl, db, cb, pb, dt, pt = scores
    return pl + MARGIN < min(dl, cl) and pb + MARGIN < min(db, cb) and pt < dt and max(db, cb, pb) <= 1


def read(raw: str | None) -> Stored | None:
    if not raw or len(raw) > 16384:
        return None
    try:
        stored = Stored.model_validate_json(raw, strict=True)
        view = stored.view
        if (
            stored.fsrs_version == calibration._FSRS_VERSION
            and stored.default_digest == calibration._WEIGHT_DIGEST
            and view.active
            and view.receipt is None
            and valid_parameters(view.parameters)
            and view.train_cards >= MIN_TRAIN
            and view.heldout_cards >= MIN_TEST
            and _better(view)
        ):
            return stored
    except (ValueError, TypeError, OverflowError):
        pass
    return None


def _validated_state(raw: str, previous: datetime | None) -> int:
    obj = json.loads(raw, object_pairs_hook=calibration._unique)
    if not isinstance(obj, dict) or obj.keys() != calibration._STATE_FIELDS:
        raise ValueError
    ident = obj["card_id"]
    if type(ident) is not int or ident <= 0 or type(obj["state"]) is not int or obj["state"] not in (1, 2, 3):
        raise ValueError
    calibration._instant(obj["due"])
    if previous is None:
        if (
            obj["last_review"] is not None
            or obj["stability"] is not None
            or obj["difficulty"] is not None
            or obj["state"] != 1
            or obj["step"] != 0
        ):
            raise ValueError
    elif (
        calibration._instant(obj["last_review"]) != previous
        or not calibration._numeric(obj["stability"], 0.001)
        or not calibration._numeric(obj["difficulty"], 1, 10)
        or (obj["step"] is not None and (type(obj["step"]) is not int or obj["step"] < 0))
    ):
        raise ValueError
    return ident


def histories(conn: sqlite3.Connection, now: datetime, deadline: float) -> list[History]:
    if conn.execute("select count(*) from review_log").fetchone()[0] > calibration.MAX_LOGS:
        return []
    rows = conn.execute(
        "select r.id,r.card_id,r.rating,"
        "case when length(cast(r.reviewed_at as blob))<=80 then r.reviewed_at end reviewed_at,"
        "case when length(cast(r.state_before_json as blob))<=? "
        "then r.state_before_json end state_before_json,"
        "e.correct,case when length(cast(e.answered_at as blob))<=80 then e.answered_at end answered_at,"
        "e.elapsed_seconds from review_log r left join review_objective_evidence e on e.review_log_id=r.id "
        "order by r.card_id,r.id",
        (calibration.MAX_STATE_BYTES,),
    )
    result = []
    current = None
    ident = None
    events: list[tuple[datetime, int]] = []
    previous = None
    blocked = False
    for row in rows:
        if monotonic() >= deadline:
            raise TimeoutError("History time budget exceeded")
        card = row["card_id"]
        if current != card:
            current, ident, events, previous, blocked = card, None, [], None, False
        if blocked:
            continue
        try:
            at = calibration._instant(row["reviewed_at"])
            rating = row["rating"]
            if (
                type(card) is not int
                or card <= 0
                or type(rating) is not int
                or rating not in (1, 2, 3, 4)
                or at > now
                or (previous is not None and at <= previous)
            ):
                raise ValueError
            found = _validated_state(row["state_before_json"], previous)
            if ident is not None and ident != found:
                raise ValueError
            ident = found
            if len(events) >= 4 and row["correct"] is not None:
                receipt = dict(row)
                receipt["previous_reviewed_at"] = previous.isoformat()
                candidate, _ = calibration._candidate(receipt, now)
                if candidate:
                    result.append(
                        History(card, row["id"], tuple(events), candidate.answered_at, candidate.correct)
                    )
                    blocked = True
                    continue
            if len(events) >= MAX_EVENTS:
                raise ValueError
            events.append((at, rating))
            previous = at
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
            blocked = True
    return sorted(result, key=lambda h: (h.answered, h.log_id))


def _subset(rows: list[History], cap: int) -> list[History]:
    if len(rows) <= cap:
        return rows
    return [rows[i * len(rows) // cap] for i in range(cap)]


def split(rows: list[History]) -> tuple[list[History], list[History]]:
    if not rows:
        return [], []
    cutoff = rows[len(rows) * 7 // 10].answered
    return (
        _subset([h for h in rows if h.answered < cutoff], MIN_TRAIN),
        _subset([h for h in rows if h.answered >= cutoff], MIN_TEST),
    )


def supported(train: list[History], held: list[History]) -> bool:
    if len(train) < MIN_TRAIN or len(held) < MIN_TEST:
        return False
    for group in (train, held):
        correct = sum(h.correct for h in group)
        if min(correct, len(group) - correct) < MIN_OUTCOME:
            return False
    initial = Counter(h.events[0][1] for h in train)
    subsequent = Counter()
    short = lapse = recovery = 0
    for h in train:
        subsequent.update({rating for _, rating in h.events[1:]})
        short += int(any((b[0] - a[0]).days == 0 for a, b in zip(h.events, h.events[1:], strict=False)))
        lapse += int(
            any((b[0] - a[0]).days >= 1 and b[1] == 1 for a, b in zip(h.events, h.events[1:], strict=False))
        )
        recovery += int(any(a[1] == 1 and b[1] > 1 for a, b in zip(h.events, h.events[1:], strict=False)))
    return (
        min(
            *(initial[r] for r in (1, 2, 3, 4)),
            *(subsequent[r] for r in (1, 2, 3, 4)),
            short,
            lapse,
            recovery,
        )
        >= MIN_CONTEXT
    )


def losses(parameters: tuple[float, ...], rows: list[History], deadline: float) -> tuple[float, float]:
    curve = Scheduler(parameters=parameters, enable_fuzzing=False)
    log, brier = [], []
    for h in rows:
        if monotonic() >= deadline:
            raise TimeoutError("Local fit exceeded its time budget")
        card = Card(card_id=h.card_id, due=h.events[0][0])
        for at, rating in h.events:
            card, _ = curve.review_card(card, Rating(rating), review_datetime=at)
        p = curve.get_card_retrievability(card, h.answered)
        if not math.isfinite(p) or not 0 <= p <= 1:
            return math.inf, math.inf
        log.append(calibration._loss(p, h.correct))
        brier.append((p - h.correct) ** 2)
    return math.fsum(log) / len(rows), math.fsum(brier) / len(rows)


def fit(train: list[History], deadline: float) -> tuple[float, ...]:
    defaults = tuple(DEFAULT_PARAMETERS)

    def objective(params: tuple[float, ...]) -> float:
        loss, _ = losses(params, train, deadline)
        penalty = (
            math.fsum(
                ((a - b) / (hi - lo)) ** 2
                for a, b, lo, hi in zip(
                    params, defaults, LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS, strict=True
                )
            )
            / 21
        )
        return loss + REGULARIZATION * penalty

    best = defaults
    score = objective(best)
    trials = 1
    for index, (low, high) in enumerate(zip(LOWER_BOUNDS_PARAMETERS, UPPER_BOUNDS_PARAMETERS, strict=True)):
        origin = best
        step = min((high - low) * 0.05, max(defaults[index] * 0.25, (high - low) * 0.005))
        for sign in (-1, 1):
            candidate = list(origin)
            candidate[index] = max(low, min(high, origin[index] + step * sign))
            proposed = tuple(candidate)
            if proposed == origin:
                continue
            trials += 1
            assert trials <= MAX_TRIALS
            value = objective(proposed)
            if value < score - 1e-10:
                best, score = proposed, value
    return best


def preview(conn: sqlite3.Connection, now: datetime, baseline: tuple[float, ...], scope: str) -> FullView:
    deadline = monotonic() + MAX_SECONDS
    mutation = (conn.total_changes, conn.execute("pragma data_version").fetchone()[0])
    try:
        train, held = split(histories(conn, now, deadline))
        view = FullView(train_cards=len(train), heldout_cards=len(held))
        if not supported(train, held):
            view.reason = (
                "Need intact fresh-card histories with chronological and diverse rating/outcome support"
            )
            return view
        candidate = fit(train, deadline)
        view.default_train_loss, _ = losses(tuple(DEFAULT_PARAMETERS), train, deadline)
        view.candidate_train_loss, _ = losses(candidate, train, deadline)
        view.default_loss, view.default_brier = losses(tuple(DEFAULT_PARAMETERS), held, deadline)
        view.current_loss, view.current_brier = losses(baseline, held, deadline)
        view.candidate_loss, view.candidate_brier = losses(candidate, held, deadline)
        if not _better(view):
            return FullView(train_cards=len(train), heldout_cards=len(held), reason="No held-out improvement")
        view.parameters = list(candidate)
        view.reason = "Retrospective candidate; confirm before changing future reviews"
        receipt = [
            _PROCESS_NONCE,
            scope,
            mutation,
            ALGORITHM,
            calibration._FSRS_VERSION,
            calibration._WEIGHT_DIGEST,
            baseline,
            [
                (
                    h.card_id,
                    h.log_id,
                    [(at.isoformat(), r) for at, r in h.events],
                    h.answered.isoformat(),
                    h.correct,
                )
                for h in train + held
            ],
            view.model_dump(),
        ]
        view.receipt = hashlib.sha256(
            json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        return view
    except (ValueError, TypeError, OverflowError, ZeroDivisionError, TimeoutError):
        return FullView(reason="Local fit unavailable")
