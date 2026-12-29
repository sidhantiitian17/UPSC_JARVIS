"""Owner-only full Prelims practice engine. No download, inferred key, or study credit.

The pinned local booklet, comparison receipts and applied key establish evidence
within this profile, not independent authentication of the author's answer key.
Wall-clock deadlines survive restart, but are not a proctoring mechanism.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import nullcontext
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from fractions import Fraction
from pathlib import Path
from secrets import token_hex
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.mains.paper_read import paper_read_snapshot
from jarvis.pyq import answer_keys, booklets
from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision
from jarvis.pyq.repair import TOTALS
from jarvis.pyq.service import PyqError, comparison, has_official_paper
from jarvis.pyq.service import _row as question_from_row

_POINTS = re.compile(r"\d{1,4}(?:/\d{1,4}|\.\d{1,3})?")
_TOKEN = re.compile(r"[a-f0-9]{64}")
_MAX_HISTORY = 100
PRIVACY_EPOCH = "pyq_full_exam_privacy_epoch_v1"


class ExamConflict(PyqError):
    """The saved exam changed or its deadline no longer allows edits."""


@dataclass(frozen=True, slots=True)
class ExamSpec:
    year: int
    paper: str
    series: str
    question_count: int
    duration_seconds: int
    correct_points: str
    wrong_deduction: str


@dataclass(frozen=True)
class _Plan:
    items: tuple[dict, ...]
    evidence: str
    reason: str | None


def _now() -> datetime:
    return datetime.now(UTC)


def _digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()
    ).hexdigest()


def _points(raw: str, *, positive: bool) -> Fraction:
    if not isinstance(raw, str) or not _POINTS.fullmatch(raw):
        raise PyqError("Give exact marking points as an unsigned decimal or fraction.")
    try:
        value = Fraction(raw)
    except (ValueError, ZeroDivisionError):
        raise PyqError("Give marking points with a nonzero denominator.") from None
    if value > 100 or (positive and value <= 0):
        raise PyqError("Correct points must be positive and marking points cannot exceed 100.")
    return value


def _validate(spec: ExamSpec) -> ExamSpec:
    if (
        type(spec.year) is not int
        or not isinstance(spec.paper, str)
        or spec.paper not in TOTALS
        or booklets.booklet_id(spec.year, spec.paper) is None
        or spec.series not in answer_keys.SERIES
    ):
        raise PyqError("Choose a supported pinned Prelims booklet and an explicit series.")
    # The current official-key importer only supports the complete 100/80 rosters.
    # An unsupported edition/count needs a reviewed importer, never a shorter mock.
    if type(spec.question_count) is not int or spec.question_count != TOTALS[spec.paper]:
        raise PyqError("The paper must use the complete roster supported by the key importer.")
    if type(spec.duration_seconds) is not int or not 1 <= spec.duration_seconds <= 21_600:
        raise PyqError("Give the paper duration in whole seconds (at most six hours).")
    return ExamSpec(
        spec.year,
        spec.paper,
        spec.series,
        spec.question_count,
        spec.duration_seconds,
        str(_points(spec.correct_points, positive=True)),
        str(_points(spec.wrong_deduction, positive=False)),
    )


def _plan(conn: sqlite3.Connection, spec: ExamSpec) -> _Plan:
    def refuse(reason: str, items: tuple[dict, ...] = ()) -> _Plan:
        return _Plan(items, "", reason)

    booklet = booklets.booklet_id(spec.year, spec.paper)
    assert booklet is not None  # validated in the caller
    database = conn.execute("pragma database_list").fetchone()[2]
    if not database:
        return refuse("An exact pinned booklet is required in the local profile.")
    try:
        booklets.read_cached_booklet(Path(database).parent, booklet)
    except booklets.BookletUnavailable:
        return refuse("Save the exact pinned booklet locally before starting.")
    key_row = conn.execute(
        "select value_json from setting where key=?",
        (f"{answer_keys.KEY_PREFIX}{spec.year}:{spec.paper}",),
    ).fetchone()
    try:
        key = json.loads(key_row[0]) if key_row else {}
        letters = key["answers"]
        if (
            key["series"] != spec.series
            or not isinstance(key["url"], str)
            or not isinstance(key["sha256"], str)
            or not has_official_paper(key["url"], key["sha256"])
            or not isinstance(key["applied_at"], str)
            or not key["applied_at"]
            or not isinstance(letters, dict)
            or len(letters) != spec.question_count
            or any(letter not in CHOICES for letter in letters.values())
        ):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        return refuse("Apply a complete owner-confirmed key for this booklet series. No key gaps are filled.")

    rows = conn.execute(
        "select p.*, c.value_json as compared_json, r.id as report_id from pyq p "
        "left join setting c on c.key='pyq.compare.' || p.id "
        "left join platform_report r on r.kind='pyq' and r.target=p.id "
        "where p.phase='prelims' and p.year=? and p.paper=? order by p.number,p.id limit ?",
        (spec.year, spec.paper, spec.question_count + 1),
    ).fetchall()
    if [row["number"] for row in rows] != list(range(1, spec.question_count + 1)):
        return refuse("The booklet needs exactly one recorded question at every original number.")
    urls = booklets.official_urls(booklet)
    digest = booklets.PAPERS[booklet][1]
    items = []
    for row in rows:
        try:
            q = question_from_row(row)
            options = q["options"]
            letter = owner_answer(q)
            if (
                q["report_id"] is not None
                or q["source_url"] not in urls
                or q["source_sha256"] != digest
                or not q["stem"].strip()
                or not isinstance(options, list)
                or len(options) != len(CHOICES)
                or not all(isinstance(option, str) and option.strip() for option in options)
                or len({option.strip().casefold() for option in options}) != len(CHOICES)
                or json.loads(q["compared_json"]) != comparison(q)
                or letter is None
                or letters.get(q["id"]) != letter
            ):
                continue
            items.append(
                {
                    "position": q["number"],
                    "number": q["number"],
                    "question_id": q["id"],
                    "page": q["page"],
                    "stem": q["stem"],
                    "options": options,
                    "revision": question_revision(q),
                    "answer": letter,
                }
            )
        except (KeyError, TypeError, ValueError):
            continue
    if len(items) != spec.question_count:
        return refuse(
            "Review every unreported question against this exact edition and its applied key.", tuple(items)
        )
    digest = _digest([asdict(spec), key, [(item["question_id"], item["revision"]) for item in items]])
    return _Plan(tuple(items), digest, None)


def _preview_id(conn: sqlite3.Connection, plan: _Plan) -> str:
    # A fresh preview after finalization permits an intentional retake.
    last = conn.execute(
        "select id from pyq_full_exam where finished_at is not null order by rowid desc limit 1"
    ).fetchone()
    epoch = conn.execute("select value_json from setting where key=?", (PRIVACY_EPOCH,)).fetchone()
    return _digest([plan.evidence, last[0] if last else None, epoch[0] if epoch else None])


def privacy_clear(conn: sqlite3.Connection) -> None:
    """Invalidate delayed Start as well as erasing existing choices and receipts."""
    # The privacy service already owns its transaction. Keep standalone
    # extension validation atomic too, without committing the caller's work.
    with nullcontext() if conn.in_transaction else transaction(conn):
        conn.execute("delete from pyq_full_exam")
        conn.execute(
            "insert into setting(key,value_json) values(?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (PRIVACY_EPOCH, json.dumps(token_hex(32))),
        )


def preview(conn: sqlite3.Connection, spec: ExamSpec) -> dict:
    spec = _validate(spec)
    with paper_read_snapshot(conn):
        plan = _plan(conn, spec)
        return {
            "eligible": len(plan.items),
            "expected": spec.question_count,
            "can_start": plan.reason is None,
            "preview_id": _preview_id(conn, plan),
            "reason": plan.reason,
        }


def _row(conn: sqlite3.Connection, run_id: str) -> sqlite3.Row:
    row = conn.execute("select * from pyq_full_exam where id=?", (run_id,)).fetchone()
    if row is None:
        raise KeyError(run_id)
    return row


def _active_row(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute("select * from pyq_full_exam where finished_at is null").fetchone()


def _spec(row: sqlite3.Row) -> ExamSpec:
    return _validate(ExamSpec(**json.loads(row["spec_json"])))


def _current_items(conn: sqlite3.Connection, row: sqlite3.Row, spec: ExamSpec) -> _Plan:
    plan = _plan(conn, spec)
    if plan.reason is None and plan.evidence != row["evidence"]:
        return _Plan((), "", "The recorded questions or key changed.")
    return plan


def _view(conn: sqlite3.Connection, row: sqlite3.Row, plan: _Plan | None = None) -> dict:
    spec = _spec(row)
    receipt = json.loads(row["receipt_json"]) if row["receipt_json"] else None
    # Final receipts are replayable without reading any live source or prompt.
    if receipt is not None:
        plan = _Plan((), "", receipt["reason"])
        choices = {}
    else:
        plan = plan or _current_items(conn, row, spec)
        choices = json.loads(row["choices_json"])
    return {
        "run_id": row["id"],
        "version": row["version"],
        "spec": asdict(spec),
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "finished_at": row["finished_at"],
        "status": receipt["status"] if receipt else "active",
        "blocked_reason": plan.reason,
        "result": receipt["result"] if receipt else None,
        "items": [
            {k: item[k] for k in ("position", "number", "question_id", "page", "stem", "options")}
            | {"choice": choices.get(str(item["position"]), {}).get("choice")}
            for item in plan.items
            if plan.reason is None
        ],
    }


def active(conn: sqlite3.Connection) -> dict | None:
    with paper_read_snapshot(conn):
        row = _active_row(conn)
        return _view(conn, row) if row is not None else None


def current(conn: sqlite3.Connection) -> dict | None:
    """One read snapshot: prefer the resumable run, otherwise the latest receipt."""
    with paper_read_snapshot(conn):
        row = _active_row(conn)
        if row is None:
            row = conn.execute(
                "select * from pyq_full_exam where finished_at is not null order by rowid desc limit 1"
            ).fetchone()
        return _view(conn, row) if row is not None else None


def start(conn: sqlite3.Connection, spec: ExamSpec, preview_id: str) -> dict:
    spec = _validate(spec)
    if not isinstance(preview_id, str) or not _TOKEN.fullmatch(preview_id):
        raise PyqError("Preview the full paper before starting.")
    with transaction(conn):
        existing = conn.execute("select * from pyq_full_exam where preview_id=?", (preview_id,)).fetchone()
        if existing is not None:
            if _spec(existing) != spec:
                raise ExamConflict("The paper or marking scheme changed. Preview again.")
            return _view(conn, existing)
        plan = _plan(conn, spec)
        if plan.reason:
            raise PyqError(plan.reason)
        if preview_id != _preview_id(conn, plan):
            raise ExamConflict("The paper or marking scheme changed. Preview again.")
        if _active_row(conn) is not None:
            raise ExamConflict("Finish the open full paper before starting another.")
        now = _now()
        expire = now + timedelta(seconds=spec.duration_seconds)
        run_id = str(uuid4())
        conn.execute(
            "insert into pyq_full_exam(id,preview_id,evidence,spec_json,started_at,expires_at,last_edit_at)"
            "values(?,?,?,?,?,?,?)",
            (
                run_id,
                preview_id,
                plan.evidence,
                json.dumps(asdict(spec)),
                now.isoformat(),
                expire.isoformat(),
                now.isoformat(),
            ),
        )
        return _view(conn, _row(conn, run_id), plan)


def _check_clock(row: sqlite3.Row, now: datetime, duration_seconds: int) -> tuple[datetime, datetime]:
    try:
        start_time = datetime.fromisoformat(row["started_at"])
        expiry = datetime.fromisoformat(row["expires_at"])
        last_edit = datetime.fromisoformat(row["last_edit_at"])
        if (
            any(stamp.utcoffset() != timedelta(0) for stamp in (start_time, expiry, last_edit))
            or expiry - start_time != timedelta(seconds=duration_seconds)
            or not start_time <= last_edit < expiry
        ):
            raise ValueError
    except (TypeError, ValueError):
        raise ExamConflict("The saved deadline or edit time is invalid; no changes were made.") from None
    if now < last_edit:
        raise ExamConflict("The clock moved backwards; your saved choices are unchanged.")
    return start_time, expiry


def choose(
    conn: sqlite3.Connection, run_id: str, position: int, choice: str | None, *, expected_version: int
) -> dict:
    if choice is not None and choice not in CHOICES:
        raise PyqError("Choose one listed option or clear it.")
    if type(position) is not int or type(expected_version) is not int or expected_version < 0:
        raise PyqError("Choose a valid original paper position and run version.")
    with transaction(conn):
        row = _row(conn, run_id)
        if row["finished_at"] is not None or row["version"] != expected_version:
            raise ExamConflict("The run changed; reload saved choices before editing.")
        spec = _spec(row)
        if not 1 <= position <= spec.question_count:
            raise PyqError("That question is outside the full paper.")
        now = _now()
        _, expiry = _check_clock(row, now, spec.duration_seconds)
        if now >= expiry:
            raise ExamConflict("Time is up. Use only answers already saved.")
        if plan := _current_items(conn, row, spec).reason:
            raise ExamConflict(plan)
        # Recheck the clock after source reads so a slow disk cannot save a late choice.
        now = _now()
        _, expiry = _check_clock(row, now, spec.duration_seconds)
        if now >= expiry:
            raise ExamConflict("Time is up. Use only answers already saved.")
        edits = json.loads(row["choices_json"])
        edits[str(position)] = {"choice": choice, "saved_at": now.isoformat()}
        conn.execute(
            "update pyq_full_exam set choices_json=?, last_edit_at=?, version=version+1 where id=?",
            (json.dumps(edits), now.isoformat(), run_id),
        )
        return {"run_id": run_id, "version": expected_version + 1, "position": position, "choice": choice}


def _grade(
    spec: ExamSpec, plan: _Plan, choices: dict, start_time: datetime, expiry: datetime, now: datetime
) -> dict:
    correct = incorrect = 0
    for number, event in choices.items():
        pos = int(number)
        saved = datetime.fromisoformat(event["saved_at"])
        choice = event["choice"]
        if (
            str(pos) != number
            or not 1 <= pos <= spec.question_count
            or not start_time <= saved < expiry
            or saved > now
            or (choice is not None and choice not in CHOICES)
        ):
            raise ValueError
        if choice == plan.items[pos - 1]["answer"]:
            correct += 1
        elif choice is not None:
            incorrect += 1
    reward = Fraction(spec.correct_points)
    deduction = Fraction(spec.wrong_deduction)
    return {
        "correct": correct,
        "incorrect": incorrect,
        "skipped": spec.question_count - correct - incorrect,
        "points": str(correct * reward - incorrect * deduction),
        "max_points": str(spec.question_count * reward),
    }


def finish(conn: sqlite3.Connection, run_id: str) -> dict:
    with transaction(conn):
        row = _row(conn, run_id)
        if row["finished_at"]:
            return _view(conn, row)
        now = _now()
        spec = _spec(row)
        start_time, expiry = _check_clock(row, now, spec.duration_seconds)
        plan = _current_items(conn, row, spec)
        result = None
        reason = plan.reason
        if reason is None:
            try:
                choices = json.loads(row["choices_json"])
                result = _grade(spec, plan, choices, start_time, expiry, now)
            except (AttributeError, KeyError, TypeError, ValueError):
                reason = "One or more saved choices lack valid timing evidence."
        receipt = {
            "status": "invalidated" if reason else ("timed_out" if now >= expiry else "finished"),
            "reason": reason,
            "result": result,
        }
        conn.execute(
            "update pyq_full_exam set finished_at=?,receipt_json=?,version=version+1 where id=?",
            (now.isoformat(), json.dumps(receipt), run_id),
        )
        return _view(conn, _row(conn, run_id), plan)


def _compatible(spec: ExamSpec, other: ExamSpec) -> bool:
    return (
        spec.paper,
        spec.question_count,
        spec.duration_seconds,
        spec.correct_points,
        spec.wrong_deduction,
    ) == (
        other.paper,
        other.question_count,
        other.duration_seconds,
        other.correct_points,
        other.wrong_deduction,
    )


def strategy(conn: sqlite3.Connection, spec: ExamSpec, attempts_a: int, attempts_b: int) -> dict:
    """Exact hypothetical arithmetic from current first scored receipts, not a performance forecast."""
    spec = _validate(spec)
    if any(type(n) is not int or not 0 <= n <= spec.question_count for n in (attempts_a, attempts_b)):
        raise PyqError("Attempt counts must be whole numbers within this paper's roster.")
    editions: set[int] = set()
    plans: dict[ExamSpec, _Plan] = {}
    correct = attempted = scanned = 0
    with paper_read_snapshot(conn):
        for row in conn.execute(
            "select * from pyq_full_exam where finished_at is not null order by rowid limit ?",
            (_MAX_HISTORY,),
        ):
            scanned += 1
            try:
                other = _spec(row)
                if other.year in editions or not _compatible(spec, other):
                    continue
                receipt = json.loads(row["receipt_json"])
                if receipt["status"] not in ("finished", "timed_out"):
                    continue
                if other not in plans:
                    plans[other] = _plan(conn, other)
                plan = plans[other]
                if plan.reason or plan.evidence != row["evidence"]:
                    continue
                now = datetime.fromisoformat(row["finished_at"])
                start_time, expiry = _check_clock(row, now, other.duration_seconds)
                if (now >= expiry) != (receipt["status"] == "timed_out"):
                    continue
                result = _grade(other, plan, json.loads(row["choices_json"]), start_time, expiry, now)
                if receipt["result"] != result or not (result["correct"] + result["incorrect"]):
                    continue
            except (AttributeError, KeyError, TypeError, ValueError):
                continue
            editions.add(other.year)
            correct += result["correct"]
            attempted += result["correct"] + result["incorrect"]
    evidence = {
        "editions": len(editions),
        "receipts_scanned": scanned,
        "receipt_scan_limit": _MAX_HISTORY,
        "correct": correct,
        "attempted": attempted,
        "a_attempted": attempts_a,
        "b_attempted": attempts_b,
    }
    if len(editions) < 2 or attempted < 20:
        return {"status": "insufficient_history", **evidence}
    accuracy = Fraction(correct, attempted)
    per_attempt = accuracy * Fraction(spec.correct_points) - (1 - accuracy) * Fraction(spec.wrong_deduction)
    return {
        "status": "hypothetical",
        **evidence,
        "historical_accuracy": str(accuracy),
        "a_expected_points": str(attempts_a * per_attempt),
        "b_expected_points": str(attempts_b * per_attempt),
        "difference": str((attempts_b - attempts_a) * per_attempt),
    }
