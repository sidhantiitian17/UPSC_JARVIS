"""Fit just the FSRS-6 decay weight on validated pre-answer snapshots."""

import math
import sqlite3
from datetime import datetime
from typing import Literal

from fsrs import Scheduler
from pydantic import BaseModel, ConfigDict

from jarvis.review import calibration

KEY = "review_personal_decay"
MINIMUM = 1000
_DEFAULT = Scheduler()
_GRID = (0.1, 0.2, 0.3, 0.5, 0.7)


class PersonalAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["apply", "reset"]


class PersonalSchedule(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    active: bool = False
    decay: float = _DEFAULT.parameters[-1]
    default_brier: float | None = None
    personal_brier: float | None = None
    cards: int = 0
    weights: str = calibration._WEIGHT_DIGEST
    reason: str = "Default schedule"


def current(conn: sqlite3.Connection) -> PersonalSchedule:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row:
        try:
            saved = PersonalSchedule.model_validate_json(row[0], strict=True)
            if (
                saved.active
                and saved.weights == calibration._WEIGHT_DIGEST
                and saved.decay in _GRID
                and saved.cards >= MINIMUM
                and saved.personal_brier is not None
                and saved.default_brier is not None
                and 0 <= saved.personal_brier < saved.default_brier <= 1
            ):
                return saved
        except (ValueError, TypeError):
            pass
    return PersonalSchedule()


def _curve(decay: float) -> Scheduler:
    return Scheduler(parameters=(*_DEFAULT.parameters[:-1], decay))


def scheduler(conn: sqlite3.Connection) -> Scheduler:
    saved = current(conn)
    return _curve(saved.decay) if saved.active else _DEFAULT


def _brier(curve: Scheduler, rows: list[calibration._Candidate]) -> float:
    return math.fsum(
        (curve.get_card_retrievability(row.card, row.answered_at) - row.correct) ** 2 for row in rows
    ) / len(rows)


def change(conn: sqlite3.Connection, action: PersonalAction, now: datetime) -> PersonalSchedule:
    if action.action == "reset":
        conn.execute("delete from setting where key=?", (KEY,))
        return PersonalSchedule()
    saved = current(conn)
    if saved.active:
        return saved
    report, train, test = calibration.cohorts(conn, now)
    # distinct_cards is None when the history scan hit its cap; that path
    # must abstain with the reason below, not fail validation.
    result = PersonalSchedule(cards=report.distinct_cards or 0)
    if report.metrics is None or len(train) < 700 or len(test) < 300:
        result.reason = (
            "History exceeds scan limit"
            if not report.history_scan_complete
            else "Need 700 earlier and 300 later eligible cards, five of each outcome per group"
        )
        return result
    best = min((_DEFAULT, *map(_curve, _GRID)), key=lambda curve: _brier(curve, train))
    result.default_brier = _brier(_DEFAULT, test)
    result.personal_brier = _brier(best, test)
    if result.personal_brier >= result.default_brier:
        result.reason = "No held-out improvement"
        return result
    result.active = True
    result.decay = best.parameters[-1]
    result.reason = "Personal decay applied to future reviews"
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, result.model_dump_json()),
    )
    return result
