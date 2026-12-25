"""Owner-confirmed handoff from a private offline booklet report to Repair Queue.

No HTTP endpoint or arbitrary remote path is exposed. A report is untrusted,
and matching the saved booklet and page references is not a text-accuracy or
answer-key attestation. Only missing English draft rows can enter the queue.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import stat
import sys
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.pyq import booklets
from jarvis.pyq.repair import TOTALS
from jarvis.pyq.service import PyqError

_MAX_REPORT = 12 * 1024 * 1024
_Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
_Page = Annotated[int, Field(ge=1, le=160)]
_Column = Annotated[int, Field(ge=1, le=2)]
_QuestionText = Annotated[str, Field(max_length=24000)]


class _Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class _Source(_Strict):
    year: Annotated[int, Field(ge=2016, le=2026)]
    paper: Literal["gs-paper-1", "csat"]
    url: Annotated[str, Field(min_length=1, max_length=512)]
    sha256: _Digest
    size: Annotated[int, Field(ge=1, le=booklets.LIMIT)]
    method: Literal["pdf_text_layer", "local_ocr_eng_hin"]


class _Location(_Strict):
    page: _Page
    column: _Column


class _Region(_Location):
    language: Literal["en", "hi", "unresolved"]
    text: Annotated[str, Field(max_length=2_000_000)]


class _Diagnostics(_Strict):
    regions: Annotated[int, Field(ge=1, le=320)]
    nonblank_unresolved: Annotated[int, Field(ge=0, le=320)]
    blank: Annotated[int, Field(ge=0, le=320)]


class _Slot(_Strict):
    number: Annotated[int, Field(ge=1, le=100)]
    status: Literal["draft", "failed", "missing"]
    reasons: Annotated[list[str], Field(max_length=12)]
    source: Annotated[list[_Location], Field(max_length=320)]
    stem: _QuestionText
    options: Annotated[dict[str, _QuestionText], Field(max_length=4)]


class _Coverage(_Strict):
    expected: Literal[80, 100]
    draft: Annotated[int, Field(ge=0, le=100)]
    failed: Annotated[int, Field(ge=0, le=100)]
    missing: Annotated[int, Field(ge=0, le=100)]
    verified: Annotated[int, Field(ge=0, le=0)]


class _Language(_Strict):
    coverage: _Coverage
    slots: Annotated[list[_Slot], Field(max_length=100)]


class _Languages(_Strict):
    en: _Language
    hi: _Language


class _Report(_Strict):
    schema_version: Annotated[int, Field(ge=1, le=1)]
    status: Literal["private_draft_review_only"]
    source: _Source
    diagnostics: _Diagnostics
    regions: Annotated[list[_Region], Field(min_length=1, max_length=320)]
    languages: _Languages


@dataclass(frozen=True)
class _Plan:
    report: _Report
    report_sha: str
    profile: str
    target: tuple[_Slot, ...]


def _on_disk(path: Path) -> Path:
    # Obvious UNC and Windows device paths are not local file selection.
    # A mapped/synchronized folder cannot reliably be determined by spelling.
    if str(path).replace("\\", "/").startswith("//"):
        raise PyqError("Choose an owner-controlled local path, not a network or device path.")
    resolved = path.resolve()
    if str(resolved).replace("\\", "/").startswith("//"):
        raise PyqError("Choose an owner-controlled local path, not a network or device path.")
    return resolved


def _profile_path(path: Path) -> Path:
    profile = _on_disk(path)
    if any(os.path.lexists(p / ".git") for p in (profile, *profile.parents)):
        raise PyqError("Use a private, local JARVIS profile outside any git checkout.")
    return profile


def _unique_object(pairs: list[tuple[str, object]]) -> dict:
    result: dict = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _bad_constant(_: str) -> None:
    raise ValueError("non-finite JSON number")


def _decode(payload: bytes) -> _Report:
    if not isinstance(payload, bytes) or not (0 < len(payload) <= _MAX_REPORT):
        raise PyqError("The private report is empty or exceeds the local size limit.")
    try:
        parsed = json.loads(
            payload.decode("utf-8"), object_pairs_hook=_unique_object, parse_constant=_bad_constant
        )
        return _Report.model_validate(parsed)
    except (UnicodeError, ValueError, ValidationError, RecursionError) as exc:
        raise PyqError("The private report has invalid or unsupported fields.") from exc


def _validate_structure(report: _Report) -> None:
    locs = {(r.page, r.column): r for r in report.regions}
    if len(locs) != len(report.regions) or (
        report.diagnostics.model_dump()
        != {
            "regions": len(locs),
            "blank": sum(not r.text.strip() for r in locs.values()),
            "nonblank_unresolved": sum(
                bool(r.text.strip()) and r.language == "unresolved" for r in locs.values()
            ),
        }
    ):
        raise PyqError("The private report's region inventory is inconsistent.")
    expected = TOTALS[report.source.paper]
    for language in ("en", "hi"):
        group = getattr(report.languages, language)
        if [slot.number for slot in group.slots] != list(range(1, expected + 1)):
            raise PyqError("The private report must have exactly one ordered entry per printed slot.")
        if group.coverage.model_dump() != {
            "expected": expected,
            "verified": 0,
            **{key: sum(s.status == key for s in group.slots) for key in ("draft", "failed", "missing")},
        }:
            raise PyqError("The private report coverage does not match the fixed roster.")
        for slot in group.slots:
            references = [(r.page, r.column) for r in slot.source]
            if references != sorted(set(references)) or any(
                loc not in locs or locs[loc].language != language for loc in references
            ):
                raise PyqError("The private report cites missing, duplicate, or wrong-language regions.")
            if slot.status == "draft":
                valid = (
                    references
                    and not slot.reasons
                    and slot.stem.strip()
                    and tuple(slot.options) == tuple("abcd")
                    and all(v.strip() for v in slot.options.values())
                )
            else:
                valid = (
                    not slot.stem
                    and not slot.options
                    and slot.reasons
                    and (slot.status == "failed" or not references)
                )
            if not valid:
                raise PyqError("The private report has an ambiguous option order or incomplete draft.")


def _prepare(profile: Path, payload: bytes) -> _Plan:
    profile = _profile_path(profile)
    report = _decode(payload)
    _validate_structure(report)
    src = report.source
    key = booklets.booklet_id(src.year, src.paper)
    if key is None or src.url not in booklets.official_urls(key) or src.sha256 != booklets.PAPERS[key][1]:
        raise PyqError("The private report edition does not match the app's pinned booklet.")
    try:
        data = booklets.read_cached_booklet(profile, key)
    except booklets.BookletUnavailable as exc:
        raise PyqError("The same official booklet must be saved in this local profile first.") from exc
    if len(data) != src.size:
        raise PyqError("The saved booklet size does not match the report.")
    try:
        extract_selected_pages(data, {region.page for region in report.regions})
    except ExtractError as exc:
        raise PyqError("The private report cites an unreadable or absent saved booklet page.") from exc
    slots = tuple(s for s in report.languages.en.slots if s.status == "draft")
    return _Plan(report, hashlib.sha256(payload).hexdigest(), str(profile), slots)


def _assert_profile(conn: sqlite3.Connection, plan: _Plan) -> None:
    actual = conn.execute("pragma database_list").fetchone()[2]
    if not actual or _on_disk(Path(actual)) != Path(plan.profile) / "jarvis.db":
        raise PyqError("The preview must use the selected local JARVIS profile database.")


def _qid(src: _Source, number: int) -> str:
    return f"PRE-{src.year}-{'GS1' if src.paper == 'gs-paper-1' else 'CSAT'}-{number:03d}"


def _snapshot(conn: sqlite3.Connection, plan: _Plan) -> tuple[list[_Slot], dict]:
    _assert_profile(conn, plan)
    src = plan.report.source
    rows = conn.execute(
        "select id,number,source_sha256,source_url,status,updated_at from pyq "
        "where phase='prelims' and year=? and paper=? order by number, id",
        (src.year, src.paper),
    ).fetchall()
    key = booklets.booklet_id(src.year, src.paper)
    if key is None:
        raise PyqError("This paper has no pinned booklet.")
    numbers: set[int] = set()
    for row in rows:
        if (
            row["number"] in numbers
            or row["id"] != _qid(src, row["number"])
            or row["source_sha256"] != src.sha256
            or row["source_url"] not in booklets.official_urls(key)
        ):
            raise PyqError("The current paper contains another edition or conflicting question IDs.")
        numbers.add(row["number"])
    # The existing Repair Queue shows only one source page at a time. A
    # candidate with cross-page options stays in the private review file.
    single_page = [slot for slot in plan.target if len({loc.page for loc in slot.source}) == 1]
    eligible = [slot for slot in single_page if slot.number not in numbers]
    for slot in eligible:
        qid = _qid(src, slot.number)
        # Never revive a previous comparison or source link for a reused ID.
        if (
            conn.execute("select 1 from setting where key=?", ("pyq.compare." + qid,)).fetchone()
            or conn.execute(
                "select 1 from link where (src_type='pyq' and src_id=?) or (dst_type='pyq' and dst_id=?)",
                (qid, qid),
            ).fetchone()
        ):
            raise PyqError("A missing slot has retained review state; no previous approval was reused.")
    receipt = hashlib.sha256(
        json.dumps(
            ["pyq-private-review-v1", plan.profile, plan.report_sha, [list(r) for r in rows]],
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    return eligible, {
        "year": src.year,
        "paper": src.paper,
        **plan.report.languages.en.coverage.model_dump(),
        "eligible": len(eligible),
        "skipped_existing": len(single_page) - len(eligible),
        "skipped_multi_page": len(plan.target) - len(single_page),
        "accept_digest": receipt,
    }


def preview(conn: sqlite3.Connection, profile: Path, payload: bytes) -> dict:
    """Return counts and exact receipt without staging anything."""
    plan = _prepare(profile, payload)
    return _snapshot(conn, plan)[1]


def apply(conn: sqlite3.Connection, profile: Path, payload: bytes, *, accepted_digest: str) -> dict:
    """Under one transaction, stage only missing slots from the accepted report."""
    if not isinstance(accepted_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", accepted_digest):
        raise PyqError("Accept the full digest from a current preview first.")
    plan = _prepare(profile, payload)
    src = plan.report.source
    with transaction(conn):
        eligible, summary = _snapshot(conn, plan)
        if eligible and summary["accept_digest"] != accepted_digest:
            raise PyqError("The report or local paper changed; generate and accept a new preview.")
        now = datetime.now(UTC).isoformat()
        conn.executemany(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,"
            "source_sha256,status,updated_at) values (?,'prelims',?,?,?,?,?,?,?,?, 'parsed',?)",
            [
                (
                    _qid(src, slot.number),
                    src.year,
                    src.paper,
                    slot.number,
                    slot.source[0].page,
                    slot.stem,
                    json.dumps(list(slot.options.values()), ensure_ascii=False),
                    src.url,
                    src.sha256,
                    now,
                )
                for slot in eligible
            ],
        )
    return {**summary, "inserted": len(eligible)}


def _read_report(path: Path) -> bytes:
    _on_disk(path)
    try:
        before = path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_size > _MAX_REPORT:
            raise PyqError("Choose a bounded regular local review.json, not a link.")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        flags |= getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(path, flags), "rb") as file:
            opened = os.fstat(file.fileno())
            if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(before, opened):
                raise PyqError("The local review file changed while opening.")
            return file.read(_MAX_REPORT + 1)
    except OSError as exc:
        raise PyqError("Could not open the local review report.") from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Preview or stage private PYQ drafts in the owner's Repair Queue"
    )
    parser.add_argument(
        "--profile", type=Path, required=True, help="Existing owner-controlled local data directory"
    )
    parser.add_argument(
        "--report", type=Path, required=True, help="Private review.json prepared from the same booklet"
    )
    parser.add_argument(
        "--accept-digest", help="Stage missing unscored drafts using the full digest from preview"
    )
    args = parser.parse_args(argv)
    try:
        profile = _profile_path(args.profile)
        db = profile / "jarvis.db"
        if not db.is_file() or db.is_symlink():
            raise PyqError("Choose an existing local JARVIS profile; no database was created.")
        payload = _read_report(args.report)
        mode = "rw" if args.accept_digest is not None else "ro"
        with closing(sqlite3.connect(f"{db.as_uri()}?mode={mode}", uri=True, isolation_level=None)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("pragma foreign_keys=on")
            conn.execute("pragma busy_timeout=5000")
            if args.accept_digest is None:
                result = preview(conn, profile, payload)
            else:
                result = apply(conn, profile, payload, accepted_digest=args.accept_digest)
    except PyqError as exc:
        print(f"Local review refused: {exc}", file=sys.stderr)
        return 2
    except (OSError, sqlite3.Error):
        print("Local review refused: the selected JARVIS database was not accessible.", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
