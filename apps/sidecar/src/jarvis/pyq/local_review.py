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
from contextlib import closing, suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from html import escape
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.pyq import booklets, companion_epoch
from jarvis.pyq.repair import TOTALS
from jarvis.pyq.service import PyqError

_MAX_REPORT = 12 * 1024 * 1024
_MAX_REVIEW_DOCUMENT = 24 * 1024 * 1024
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
            [
                "pyq-private-review-v2",
                companion_epoch.read(conn),
                plan.profile,
                plan.report_sha,
                [list(r) for r in rows],
            ],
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


def _unresolved_slots(report: _Report, language: str) -> list[_Slot]:
    slots = getattr(report.languages, language).slots
    if language == "hi":
        return slots
    return [slot for slot in slots if slot.status != "draft" or len({loc.page for loc in slot.source}) != 1]


def _review_html(plan: _Plan) -> tuple[bytes, dict]:
    """A static, private human-reading view; no copied PDF, scripts, network resources or form."""
    report = plan.report
    src = report.source
    out = [
        '<!doctype html><html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
        "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; object-src 'none'\">",
        "<title>Private unresolved PYQ review</title>",
        "<style>body{font:16px/1.5 system-ui,sans-serif;max-width:980px;margin:2rem auto;padding:1rem;"
        "background:#fff;color:#17202a} summary{cursor:pointer;padding:.5rem} details{border:1px solid #ccc;"
        "border-radius:.3rem;margin:.5rem 0;padding:.3rem} pre{white-space:pre-wrap;overflow-wrap:anywhere;"
        "font:inherit;background:#f4f5f6;padding:.5rem}code{overflow-wrap:anywhere}</style></head><body>",
        "<h1>Private unresolved PYQ review</h1>",
        "<p>Manual comparison pending. This document does not record or accept comparison, score a question, "
        "or change any app row. No decision is inherited from an English question.</p>",
        f"<p>Paper: {src.year} {escape(src.paper)} · Source SHA-256: <code>{escape(src.sha256)}</code></p>",
        f"<p>Report SHA-256: <code>{escape(plan.report_sha)}</code> · "
        f"Extraction method: {escape(src.method)}</p>",
        "<p>Open the same saved original PDF independently. The source regions reproduce the local "
        "extraction, not a proof that the extracted words or choices match the paper. Inspect the printed "
        "number, every listed page/column and the shared passage or figure. Keep this document private.</p>",
    ]
    totals: dict = {}
    for language, name, key in (("en", "English", "english_slots"), ("hi", "Hindi", "hindi_slots")):
        slots = _unresolved_slots(report, language)
        totals[key] = len(slots)
        out.append(f"<h2>{name} unresolved slots ({len(slots)})</h2>")
        for slot in slots:
            status = {
                "draft": "Manual comparison pending",
                "failed": "Source attention required",
                "missing": "No printed anchor",
            }[slot.status]
            out.append(
                f"<details><summary>{name} — Q{slot.number:03d} · {status}</summary>"
                "<p>Comparison decision: not recorded in the app for this unresolved candidate.</p>"
            )
            if slot.source:
                out.append("<p>Original PDF regions: ")
                for loc in slot.source:
                    out.append(
                        f'<a href="#region-{loc.page}-{loc.column}">Page {loc.page}, column {loc.column}</a> '
                    )
                out.append("</p>")
            else:
                out.append("<p>No exact source page was found. Inspect the region inventory manually.</p>")
            if slot.reasons:
                out.append("<p>Flags: " + escape(", ".join(slot.reasons)) + "</p>")
            if slot.status == "draft":
                out.append(f'<pre lang="{language}">{escape(slot.stem)}</pre><ol type="a">')
                for value in slot.options.values():
                    out.append(f'<li lang="{language}">{escape(value)}</li>')
                out.append("</ol>")
            out.append("</details>")
    unassigned = [r for r in report.regions if r.language == "unresolved"]
    totals["unassigned_regions"] = len(unassigned)
    totals["comparison_decisions_recorded"] = 0
    out.append(f"<h2>Unassigned regions ({len(unassigned)})</h2>")
    for r in unassigned:
        out.append(f'<p><a href="#region-{r.page}-{r.column}">Page {r.page}, column {r.column}</a></p>')
    out.append("<h2>Extracted region inventory</h2>")
    for region in sorted(report.regions, key=lambda r: (r.page, r.column)):
        out.append(
            f'<details id="region-{region.page}-{region.column}"><summary>Page {region.page}, '
            f"column {region.column} · {escape(region.language)}</summary>"
            f"<pre>{escape(region.text) if region.text.strip() else '(no extracted text)'}</pre></details>"
        )
    out.append("</body></html>")
    document = "\n".join(out).encode("utf-8")
    if len(document) > _MAX_REVIEW_DOCUMENT:
        raise PyqError("The private review document exceeds the local export limit.")
    return document, totals


def export_unresolved(conn: sqlite3.Connection, profile: Path, payload: bytes, output: Path) -> dict:
    """Read-only SQLite and source handling; only the explicitly requested private file is created."""
    target = _profile_path(output)
    if os.path.lexists(output) or os.path.lexists(target):
        raise PyqError("The private unresolved review directory already exists.")
    if not target.parent.is_dir():
        raise PyqError("Choose a new review directory with an existing local parent.")
    plan = _prepare(profile, payload)
    _assert_profile(conn, plan)
    document, summary = _review_html(plan)
    try:
        target.mkdir(mode=0o700)
    except OSError as exc:
        raise PyqError("Could not reserve the private unresolved review directory.") from exc
    staged = target / ".unresolved.tmp"
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(staged, flags, 0o600), "wb") as file:
            file.write(document)
        os.replace(staged, target / "unresolved-review.html")
    except OSError as exc:
        with suppress(OSError):
            staged.unlink(missing_ok=True)
            target.rmdir()
        raise PyqError("Could not export the private unresolved review.") from exc
    return summary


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
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument(
        "--accept-digest", help="Stage missing unscored drafts using the full digest from preview"
    )
    actions.add_argument(
        "--unresolved-dir", type=Path, help="Export a private static unresolved review document"
    )
    actions.add_argument(
        "--queue-preview", action="store_true", help="Preview the independent companion queue"
    )
    actions.add_argument("--queue-accept-digest", help="Accept the full companion preview digest")
    args = parser.parse_args(argv)
    try:
        profile = _profile_path(args.profile)
        db = profile / "jarvis.db"
        if not db.is_file() or db.is_symlink():
            raise PyqError("Choose an existing local JARVIS profile; no database was created.")
        payload = _read_report(args.report)
        mode = "rw" if args.accept_digest is not None or args.queue_accept_digest is not None else "ro"
        with closing(sqlite3.connect(f"{db.as_uri()}?mode={mode}", uri=True, isolation_level=None)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("pragma foreign_keys=on")
            conn.execute("pragma busy_timeout=5000")
            if args.queue_preview or args.queue_accept_digest is not None:
                from jarvis.pyq import companion_review

                if args.queue_preview:
                    result = companion_review.preview_import(conn, profile, payload)
                else:
                    result = companion_review.accept_import(
                        conn, profile, payload, accepted_digest=args.queue_accept_digest
                    )
            elif args.unresolved_dir is not None:
                result = export_unresolved(conn, profile, payload, args.unresolved_dir)
            elif args.accept_digest is None:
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
