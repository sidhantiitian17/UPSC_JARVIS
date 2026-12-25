"""Retrospective current-default FSRS curve check; no parameter fitting or writes."""

from __future__ import annotations

import hashlib
import json
import math
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from importlib.metadata import PackageNotFoundError, version
from typing import Literal

from fsrs import Card, Scheduler
from pydantic import BaseModel

MAX_LOGS = 50_000
MAX_STATE_BYTES = 8192
MIN_CARDS = 100
MIN_EARLIER = 70
MIN_HELDOUT = 30
MIN_LABEL = 5
MIN_DELAY = 86400
# Fixed log-loss clipping for both curves. Brier uses the unmodified probabilities.
EPSILON = 1e-6
_CURVE = Scheduler(enable_fuzzing=False)
try:
    _FSRS_VERSION = version("fsrs")
except PackageNotFoundError:
    _FSRS_VERSION = "metadata-unavailable"
_WEIGHT_DIGEST = hashlib.sha256(
    json.dumps(_CURVE.parameters, separators=(",", ":")).encode("ascii")
).hexdigest()
_STATE_FIELDS = {"card_id", "state", "step", "stability", "difficulty", "due", "last_review"}


class ExclusionCounts(BaseModel):
    invalid_receipt: int = 0
    missing_predecessor: int = 0
    unmeasured_interval: int = 0
    interval_mismatch: int = 0
    short_delay: int = 0
    invalid_snapshot: int = 0


class Cohort(BaseModel):
    cards: int
    correct: int
    first_answered_at: str | None
    last_answered_at: str | None


class Metrics(BaseModel):
    observed_fraction: float
    mean_predicted: float
    brier: float
    log_loss: float
    earlier_prevalence: float
    prevalence_brier: float
    prevalence_log_loss: float


class CalibrationOut(BaseModel):
    as_of: str
    status: Literal["ready-descriptive", "abstain"] = "abstain"
    reason: Literal[
        "history-cap",
        "insufficient-distinct",
        "insufficient-chronological-split",
        "insufficient-label-support",
        "available-descriptive",
    ]
    total_review_logs: int
    objective_receipts: int
    unlabelled_review_logs: int
    history_scan_complete: bool
    eligible_receipts: int | None = None
    excluded: ExclusionCounts | None = None
    distinct_cards: int | None = None
    repeat_eligible_receipts: int | None = None
    earlier: Cohort | None = None
    heldout: Cohort | None = None
    metrics: Metrics | None = None
    fsrs_version: str = _FSRS_VERSION
    default_weights_sha256: str = _WEIGHT_DIGEST
    model: Literal["current-default-curve-on-stored-prior-state"] = (
        "current-default-curve-on-stored-prior-state"
    )
    interpretation: str = (
        "Retrospective check of the current default FSRS curve on recorded pre-answer state, "
        "not exact historical-version predictions or personalized parameters. "
        "One earliest eligible objective "
        "response per card; earlier 70% vs later 30% by answer timestamp, ties held out. "
        "Requires 100 distinct cards, at least 70 earlier and 30 later, and five of each outcome in both. "
        "Only delayed (at least one day), internally consistent app-tracked responses; "
        "legacy ratings alone, historical source identity, unknown/off-app exposures "
        "and missing initial histories "
        "cannot be reconstructed. "
        "Repeated analysis is not prospective or a sealed test. "
        "No training, scheduler mutation or mastery claim."
    )


@dataclass(frozen=True)
class _Candidate:
    card_id: int
    log_id: int
    answered_at: datetime
    correct: int
    probability: float
    card: Card


def _instant(value: object) -> datetime:
    if not isinstance(value, str) or len(value) > 80:
        raise ValueError
    parsed = datetime.fromisoformat(value)
    if parsed.utcoffset() is None:
        raise ValueError
    return parsed.astimezone(UTC)


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def _numeric(value: object, low: float, high: float = math.inf) -> bool:
    return type(value) in (float, int) and math.isfinite(value) and low <= value <= high


def _probability(raw: object, previous: datetime, answered: datetime) -> tuple[float, Card]:
    if not isinstance(raw, str):
        raise ValueError
    state = json.loads(raw, object_pairs_hook=_unique)
    if not isinstance(state, dict) or state.keys() != _STATE_FIELDS:
        raise ValueError
    if (
        type(state["card_id"]) is not int
        or state["card_id"] <= 0
        or type(state["state"]) is not int
        or state["state"] not in (1, 2, 3)
        or (state["step"] is not None and (type(state["step"]) is not int or state["step"] < 0))
        or not _numeric(state["stability"], 0)
        or state["stability"] <= 0
        or not _numeric(state["difficulty"], 1, 10)
        or _instant(state["last_review"]) != previous
        or _instant(state["due"]) > answered
    ):
        raise ValueError
    card = Card.from_dict(state)
    p = _CURVE.get_card_retrievability(card, answered)
    if not math.isfinite(p) or not 0 <= p <= 1:
        raise ValueError
    return p, card


def _candidate(row: sqlite3.Row, now: datetime) -> tuple[_Candidate | None, str | None]:
    try:
        if (
            type(row["card_id"]) is not int
            or row["card_id"] <= 0
            or type(row["id"]) is not int
            or row["id"] <= 0
            or type(row["correct"]) is not int
            or row["correct"] not in (0, 1)
            or type(row["rating"]) is not int
            or row["rating"] not in (1, 2, 3, 4)
            or (row["correct"] == 0 and row["rating"] != 1)
        ):
            raise ValueError
        answered = _instant(row["answered_at"])
        rated = _instant(row["reviewed_at"])
        if not timedelta(0) <= rated - answered < timedelta(minutes=10) or rated > now:
            raise ValueError
        previous = _instant(row["previous_reviewed_at"]) if row["previous_reviewed_at"] is not None else None
        if previous is not None and previous > answered:
            raise ValueError
    except (ValueError, TypeError, OverflowError):
        return None, "invalid_receipt"
    if previous is None:
        return None, "missing_predecessor"
    elapsed = row["elapsed_seconds"]
    if elapsed is None:
        return None, "unmeasured_interval"
    if type(elapsed) is not int or elapsed < 0 or elapsed != int((answered - previous).total_seconds()):
        return None, "interval_mismatch"
    if elapsed < MIN_DELAY:
        return None, "short_delay"
    try:
        p, card = _probability(row["state_before_json"], previous, answered)
    except (
        ValueError,
        TypeError,
        KeyError,
        OverflowError,
        AttributeError,
        RecursionError,
        ZeroDivisionError,
    ):
        return None, "invalid_snapshot"
    return _Candidate(row["card_id"], row["id"], answered, row["correct"], p, card), None


def _cohort(rows: list[_Candidate]) -> Cohort:
    return Cohort(
        cards=len(rows),
        correct=sum(row.correct for row in rows),
        first_answered_at=rows[0].answered_at.isoformat() if rows else None,
        last_answered_at=rows[-1].answered_at.isoformat() if rows else None,
    )


def _loss(p: float, label: int) -> float:
    clipped = min(1 - EPSILON, max(EPSILON, p))
    return -math.log(clipped if label else 1 - clipped)


def _metrics(earlier: list[_Candidate], heldout: list[_Candidate]) -> Metrics:
    prevalence = sum(item.correct for item in earlier) / len(earlier)
    count = len(heldout)
    return Metrics(
        observed_fraction=sum(item.correct for item in heldout) / count,
        mean_predicted=math.fsum(item.probability for item in heldout) / count,
        brier=math.fsum((item.probability - item.correct) ** 2 for item in heldout) / count,
        log_loss=math.fsum(_loss(item.probability, item.correct) for item in heldout) / count,
        earlier_prevalence=prevalence,
        prevalence_brier=math.fsum((prevalence - item.correct) ** 2 for item in heldout) / count,
        prevalence_log_loss=math.fsum(_loss(prevalence, item.correct) for item in heldout) / count,
    )


def snapshot(conn: sqlite3.Connection, now: datetime) -> CalibrationOut:
    """Caller holds one consistent read transaction; no private content is read."""
    return cohorts(conn, now)[0]


def cohorts(
    conn: sqlite3.Connection, now: datetime
) -> tuple[CalibrationOut, list[_Candidate], list[_Candidate]]:
    now = now.astimezone(UTC)
    logs, labelled = conn.execute(
        "select count(*),count(e.review_log_id) from review_log r "
        "left join review_objective_evidence e on e.review_log_id=r.id"
    ).fetchone()
    objective = conn.execute("select count(*) from review_objective_evidence").fetchone()[0]
    result = CalibrationOut(
        as_of=now.isoformat(),
        reason="history-cap",
        total_review_logs=logs,
        objective_receipts=objective,
        unlabelled_review_logs=logs - labelled,
        history_scan_complete=False,
    )
    if logs > MAX_LOGS or objective > MAX_LOGS:
        return result, [], []
    excluded = ExclusionCounts(invalid_receipt=objective - labelled)
    first: dict[int, _Candidate] = {}
    eligible = 0
    # Predecessor from the complete review log (including unlabelled scheduling
    # events), not just the objective subset. Bound state material before reading.
    cursor = conn.execute(
        "with ordered as (select id,card_id,lag(case when typeof(reviewed_at)='text' "
        "and length(cast(reviewed_at as blob))<=80 then reviewed_at else '' end) over "
        "(partition by card_id order by id) previous_reviewed_at from review_log) "
        "select r.id,r.card_id,r.rating,case when typeof(r.reviewed_at)='text' and "
        "length(cast(r.reviewed_at as blob))<=80 then r.reviewed_at else '' end reviewed_at,"
        "o.previous_reviewed_at,e.correct,case when typeof(e.answered_at)='text' and "
        "length(cast(e.answered_at as blob))<=80 then e.answered_at else '' end answered_at,"
        "case when typeof(e.elapsed_seconds)='integer' or e.elapsed_seconds is null "
        "then e.elapsed_seconds else -1 end elapsed_seconds,"
        "case when typeof(r.state_before_json)='text' and "
        "length(cast(r.state_before_json as blob))<=? then r.state_before_json end state_before_json "
        "from review_objective_evidence e join review_log r on r.id=e.review_log_id "
        "join ordered o on o.id=r.id order by r.id",
        (MAX_STATE_BYTES,),
    )
    for row in cursor:
        candidate, reason = _candidate(row, now)
        if candidate is None:
            assert reason is not None
            setattr(excluded, reason, getattr(excluded, reason) + 1)
            continue
        eligible += 1
        prior = first.get(candidate.card_id)
        if prior is None or (candidate.answered_at, candidate.log_id) < (prior.answered_at, prior.log_id):
            first[candidate.card_id] = candidate
    rows = sorted(first.values(), key=lambda item: (item.answered_at, item.log_id))
    # Never split equal timestamps across earlier and later cohorts. Membership
    # depends only on card identity and time, not correctness/probability.
    cutoff = rows[len(rows) * 70 // 100].answered_at if rows else None
    earlier = [row for row in rows if cutoff is not None and row.answered_at < cutoff]
    heldout = [row for row in rows if cutoff is not None and row.answered_at >= cutoff]
    result.history_scan_complete = True
    result.eligible_receipts = eligible
    result.excluded = excluded
    result.distinct_cards = len(rows)
    result.repeat_eligible_receipts = eligible - len(rows)
    result.earlier = _cohort(earlier)
    result.heldout = _cohort(heldout)
    if len(rows) < MIN_CARDS:
        result.reason = "insufficient-distinct"
    elif len(earlier) < MIN_EARLIER or len(heldout) < MIN_HELDOUT:
        result.reason = "insufficient-chronological-split"
    elif any(
        min(cohort.correct, cohort.cards - cohort.correct) < MIN_LABEL
        for cohort in (result.earlier, result.heldout)
    ):
        result.reason = "insufficient-label-support"
    else:
        result.reason = "available-descriptive"
        result.status = "ready-descriptive"
        result.metrics = _metrics(earlier, heldout)
    return result, earlier, heldout
