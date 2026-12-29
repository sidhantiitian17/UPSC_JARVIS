"""Owner-directed unresolved booklet review, deliberately disconnected from scored PYQs."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import sqlite3
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.pyq import booklets, companion_epoch
from jarvis.pyq.local_review import (
    _assert_profile,
    _Digest,
    _Location,
    _Plan,
    _prepare,
    _QuestionText,
    _Slot,
    _Strict,
    _unresolved_slots,
)
from jarvis.pyq.service import PyqError

Language = Literal["en", "hi"]
State = Literal["pending", "compared", "deferred", "needs_correction"]
Decision = Literal["compared", "deferred", "needs_correction"]
MAX_RECORD = 49152
_ID = re.compile(r"(?:gs|cs)\d{2}:(?:en|hi):\d{3}")


class CompanionConflict(PyqError):
    """The expected local comparison generation changed."""


class CompanionDecisionIn(_Strict):
    expected_revision: _Digest
    edition_sha: _Digest
    decision: Decision
    owner_confirmed: bool
    note: Annotated[str, Field(max_length=2000)] = ""
    stem: _QuestionText | None = None
    options: Annotated[list[_QuestionText], Field(min_length=4, max_length=4)] | None = None
    source: Annotated[list[_Location], Field(max_length=320)] | None = None


class OwnerComparison(_Strict):
    decision: Decision
    note: Annotated[str, Field(max_length=2000)] = ""
    stem: _QuestionText | None = None
    options: Annotated[list[_QuestionText], Field(min_length=4, max_length=4)] | None = None
    source: Annotated[list[_Location], Field(max_length=320)] | None = None


class CompanionItem(_Strict):
    id: str
    booklet_id: str
    language: Language
    number: int
    edition_sha: _Digest
    report_sha: _Digest
    revision: _Digest
    candidate: _Slot
    comparison_state: State
    comparison: OwnerComparison | None
    edition_current: bool


class CompanionQueue(_Strict):
    counts: dict[State, int]
    item: CompanionItem | None


def _serialized(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _bounded(value: object) -> str:
    data = _serialized(value)
    if len(data.encode("utf-8")) > MAX_RECORD:
        raise PyqError("A companion record exceeds the bounded private queue limit; retain it in the report.")
    return data


def _id(key: str, language: str, number: int) -> str:
    return f"{key}:{language}:{number:03d}"


def _target(plan: _Plan) -> tuple[str, list[tuple[str, str, _Slot, str]]]:
    key = booklets.booklet_id(plan.report.source.year, plan.report.source.paper)
    if key is None:
        raise PyqError("This report has no pinned booklet.")
    out = []
    for language in ("en", "hi"):
        for slot in _unresolved_slots(plan.report, language):
            out.append((_id(key, language, slot.number), language, slot, _bounded(slot.model_dump())))
    return key, out


def _import_snapshot(conn: sqlite3.Connection, plan: _Plan) -> tuple[list[tuple], dict]:
    _assert_profile(conn, plan)
    key, target = _target(plan)
    src = plan.report.source
    rows = conn.execute(
        "select id,edition_sha,candidate_json,revision from pyq_companion_review "
        "where booklet_id=? order by id",
        (key,),
    ).fetchall()
    current = {row["id"]: row for row in rows}
    insert = []
    conflict = []
    preserved = 0
    for identity, language, slot, content in target:
        existing = current.get(identity)
        if existing is None:
            insert.append((identity, key, language, slot.number, src.sha256, plan.report_sha, content))
        elif existing["edition_sha"] != src.sha256 or existing["candidate_json"] != content:
            conflict.append(identity)
        else:
            preserved += 1
    receipt = hashlib.sha256(
        _serialized(
            [
                "companion-v2",
                companion_epoch.read(conn),
                plan.profile,
                plan.report_sha,
                [list(row) for row in rows],
            ]
        ).encode()
    ).hexdigest()
    return insert, {
        "paper": key,
        "eligible": len(insert),
        "preserved": preserved,
        "conflicts": len(conflict),
        "conflict_ids": conflict,
        "accept_digest": receipt,
    }


def preview_import(conn: sqlite3.Connection, profile: Path, payload: bytes) -> dict:
    return _import_snapshot(conn, _prepare(profile, payload))[1]


def accept_import(conn: sqlite3.Connection, profile: Path, payload: bytes, *, accepted_digest: str) -> dict:
    if not isinstance(accepted_digest, str) or not re.fullmatch(r"[0-9a-f]{64}", accepted_digest):
        raise PyqError("Accept the full companion preview digest first.")
    plan = _prepare(profile, payload)
    with transaction(conn):
        insert, summary = _import_snapshot(conn, plan)
        if insert and summary["accept_digest"] != accepted_digest:
            raise PyqError("The report or local companion queue changed; accept a new preview.")
        conn.executemany(
            "insert into pyq_companion_review(id,booklet_id,language,number,edition_sha,report_sha,"
            "candidate_json,revision) values (?,?,?,?,?,?,?,?)",
            [(*row, secrets.token_hex(32)) for row in insert],
        )
    return {**summary, "inserted": len(insert)}


def _row(row: sqlite3.Row) -> CompanionItem:
    try:
        data = dict(row)
        candidate_json = data.pop("candidate_json")
        owner_json = data.pop("owner_json")
        data["candidate"] = _Slot.model_validate_json(candidate_json)
        data["comparison"] = OwnerComparison.model_validate_json(owner_json) if owner_json else None
        pinned = booklets.PAPERS.get(data["booklet_id"])
        data["edition_current"] = bool(pinned and pinned[1] == data["edition_sha"])
        item = CompanionItem.model_validate(data)
        if (
            item.id != _id(item.booklet_id, item.language, item.number)
            or item.candidate.number != item.number
        ):
            raise ValueError("inconsistent identity")
        if item.comparison_state != (item.comparison.decision if item.comparison else "pending"):
            raise ValueError("inconsistent decision")
        return item
    except (ValueError, TypeError, KeyError, ValidationError) as exc:
        raise PyqError("A private companion record is malformed; nothing can be accepted from it.") from exc


def _read(conn: sqlite3.Connection, item_id: str) -> CompanionItem:
    if not _ID.fullmatch(item_id):
        raise PyqError("Unknown companion identity.")
    row = conn.execute("select * from pyq_companion_review where id=?", (item_id,)).fetchone()
    if row is None:
        raise CompanionConflict("The companion row is no longer present. Reload its queue.")
    return _row(row)


def queue(conn: sqlite3.Connection, language: Language, state: State, after: str | None) -> CompanionQueue:
    counts: dict = dict.fromkeys(("pending", "compared", "deferred", "needs_correction"), 0)
    for row in conn.execute(
        "select comparison_state,count(*) from pyq_companion_review where language=? "
        "group by comparison_state",
        (language,),
    ):
        counts[row[0]] = row[1]
    if after is not None and not _ID.fullmatch(after):
        raise PyqError("Invalid companion cursor.")
    row = conn.execute(
        "select * from pyq_companion_review where language=? and comparison_state=? "
        "and id>? order by id limit 1",
        (language, state, after or ""),
    ).fetchone()
    return CompanionQueue(counts=counts, item=_row(row) if row else None)


def _check_revision(item: CompanionItem, body: CompanionDecisionIn) -> None:
    if item.revision != body.expected_revision:
        raise CompanionConflict("Your comparison changed; reload before accepting a different decision.")
    if not item.edition_current or item.edition_sha != body.edition_sha:
        raise PyqError("The companion edition does not match the currently pinned saved original.")


def _owner_evidence(item: CompanionItem, profile: Path, body: CompanionDecisionIn) -> OwnerComparison:
    if not body.owner_confirmed:
        raise PyqError("Explicitly confirm your separate review decision.")
    if body.decision == "compared":
        if not (
            body.stem
            and body.stem.strip()
            and body.options
            and all(x.strip() for x in body.options)
            and body.source
        ):
            raise PyqError("Enter the complete text, four ordered choices and exact booklet regions.")
        locations = [(loc.page, loc.column) for loc in body.source]
        original = {(loc.page, loc.column) for loc in item.candidate.source}
        if locations != sorted(set(locations)) or not original <= set(locations):
            raise PyqError("Retain every cited page and column in your owner comparison.")
        try:
            data = booklets.read_cached_booklet(profile, item.booklet_id)
            extract_selected_pages(data, {loc.page for loc in body.source})
        except (booklets.BookletUnavailable, ExtractError) as exc:
            raise PyqError("The exact saved booklet pages must be available for manual comparison.") from exc
    elif body.stem is not None or body.options is not None or body.source is not None:
        raise PyqError("Only an explicit compared decision may save owner-entered text and pages.")
    return OwnerComparison.model_validate(
        body.model_dump(exclude={"expected_revision", "edition_sha", "owner_confirmed"})
    )


def decide(conn: sqlite3.Connection, profile: Path, item_id: str, body: CompanionDecisionIn) -> CompanionItem:
    before = _read(conn, item_id)
    _check_revision(before, body)
    evidence = _owner_evidence(before, profile, body)
    owner_json = _bounded(evidence.model_dump())
    with transaction(conn):
        current = _read(conn, item_id)
        _check_revision(current, body)
        revision = secrets.token_hex(32)
        conn.execute(
            "update pyq_companion_review set comparison_state=?,owner_json=?,revision=? where id=?",
            (body.decision, owner_json, revision, item_id),
        )
        return _read(conn, item_id)
