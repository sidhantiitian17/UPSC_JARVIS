"""Fit just the FSRS-6 decay weight on validated pre-answer snapshots."""

import math
import sqlite3
from datetime import datetime
from typing import Literal

from fsrs import Scheduler
from pydantic import BaseModel, ConfigDict

from jarvis.review import calibration, full_personal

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


def _raw(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    return row[0] if row else None


def _legacy_saved(raw: str | None) -> PersonalSchedule:
    if raw:
        try:
            saved = PersonalSchedule.model_validate_json(raw, strict=True)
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


def current(conn: sqlite3.Connection) -> PersonalSchedule:
    raw = _raw(conn)
    full = full_personal.read(raw)
    if full:
        return PersonalSchedule(
            active=True,
            decay=full.view.parameters[-1],
            default_brier=full.view.default_brier,
            personal_brier=full.view.candidate_brier,
            cards=full.view.train_cards + full.view.heldout_cards,
            reason="Full-weight replay applied; future reviews only",
        )
    return _legacy_saved(raw)


def _curve(decay: float) -> Scheduler:
    return Scheduler(parameters=(*_DEFAULT.parameters[:-1], decay))


def scheduler(conn: sqlite3.Connection) -> Scheduler:
    raw = _raw(conn)
    full = full_personal.read(raw)
    if full:
        return Scheduler(parameters=tuple(full.view.parameters))
    saved = _legacy_saved(raw)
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


def full_status(conn: sqlite3.Connection) -> full_personal.FullView:
    full = full_personal.read(_raw(conn))
    return full.view if full else full_personal.FullView()


def change_full(
    conn: sqlite3.Connection, action: full_personal.FullAction, now: datetime, scope: str
) -> full_personal.FullView:
    raw = _raw(conn)
    full = full_personal.read(raw)
    if action.action == "rollback":
        if full:
            previous = full.previous
            if _legacy_saved(previous).active:
                conn.execute("update setting set value_json=? where key=?", (previous, KEY))
            else:
                conn.execute("delete from setting where key=?", (KEY,))
        return full_personal.FullView(
            reason="Previous schedule restored for future reviews" if full else "Full fit not active"
        )
    if full:
        if action.action == "apply":
            raise ValueError("Full fit is already active; rollback before fitting again")
        return full.view
    proposal = full_personal.preview(conn, now, tuple(scheduler(conn).parameters), scope)
    if action.action == "preview":
        return proposal
    if not proposal.receipt or proposal.receipt != action.receipt:
        raise ValueError("Full fit receipt changed or not eligible; preview again")
    proposal.active = True
    proposal.receipt = None
    proposal.reason = "Full-weight replay applied to future reviews only"
    stored = full_personal.Stored(
        fsrs_version=calibration._FSRS_VERSION,
        default_digest=calibration._WEIGHT_DIGEST,
        view=proposal,
        previous=raw if _legacy_saved(raw).active else None,
    )
    if not full_personal.read(stored.model_dump_json()):
        raise ValueError("Invalid full fit; previous schedule retained")
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, stored.model_dump_json()),
    )
    return proposal
