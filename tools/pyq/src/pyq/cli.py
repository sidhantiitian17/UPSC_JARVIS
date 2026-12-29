from __future__ import annotations

import argparse
import hashlib
import sys
import time
from pathlib import Path

from pyq import pipeline
from pyq.extract import extract_pdf
from pyq.fetch import DEFAULT_UA, Fetcher, HttpxClient, Throttle
from pyq.keys import KeyError_, review_key_binding
from pyq.local_booklet import LocalBookletError, prepare_local_booklet
from pyq.prelims_coverage_metadata import summarize_local_slots
from pyq.render import load_md
from pyq.repair import repair_all
from pyq.review import verify_questions
from pyq.syllabus import syllabus_to_md

DEFAULT_OUT = Path("datasets/pyq")


def _summary(records) -> str:
    counts: dict[str, int] = {}
    for r in records:
        counts[r.status] = counts.get(r.status, 0) + 1
    return ", ".join(f"{k}={v}" for k, v in sorted(counts.items()))


def cmd_fetch(a) -> int:
    f = Fetcher(HttpxClient(), a.out, Throttle(a.delay), user_agent=DEFAULT_UA)
    print("fetched:", _summary(f.run()))
    return 0


def cmd_extract(a) -> int:
    for n in pipeline.extract_all(a.out, ocr=a.ocr, only=a.only):
        print("note:", n)
    return 0


def cmd_parse(a) -> int:
    for n in pipeline.parse_all(a.out):
        print("note:", n)
    return 0


def cmd_repair(a) -> int:
    counts = repair_all(a.out)
    before, after = counts["before"], counts["after"]
    print(f"repair: parsed {before['parsed']} -> {after['parsed']}, failed {before['failed']} -> {after['failed']}; "
          f"report: {a.out / 'reports' / 'repair.md'}")
    return 0


def cmd_validate(a) -> int:
    _, issues = pipeline.validate_all(a.out)
    errors = 0
    for key, items in sorted(issues.items()):
        for i in items:
            errors += i.level == "error"
            print(f"{i.level.upper():7} {key} {i.qid or ''} [{i.code}] {i.message}")
    print(f"{errors} error(s); report: {a.out / 'reports' / 'coverage.md'}")
    return 1 if errors else 0


def cmd_review(a) -> int:
    print("wrote", pipeline.review_all(a.out, a.seed, a.fraction))
    return 0


def cmd_review_local_booklet(a) -> int:
    report = prepare_local_booklet(
        a.pdf, a.review_dir, year=a.year, paper=a.paper, authorized=a.authorized_local_copy,
        ocr=a.ocr or a.ocr_english, ocr_language="eng" if a.ocr_english else "eng+hin",
    )
    print("Private local review prepared. Nothing was imported, scored, or verified.")
    ocr_preview = report["schema_version"] == 2
    absent = "unprocessed" if ocr_preview else "missing"
    for language, paper in report["languages"].items():
        c = paper["coverage"]
        print(f"{language}: {c['draft']} draft, {c['failed']} failed, {c[absent]} {absent}, "
              f"{c['verified']} verified ({c['expected']} expected)")
        if a.nominal_coverage:
            try:
                counts = summarize_local_slots(a.year, a.paper, paper["slots"], ocr=ocr_preview)
            except ValueError as exc:
                raise LocalBookletError("Cannot summarize the local roster.") from exc
            labels = counts["reported_singleton_status"]
            print(
                f"{language} nominal (this run only): {labels['draft']} draft, "
                f"{counts['missing_in_supplied']} missing, {labels['failed']} failed, "
                f"{labels['unprocessed']} unprocessed, {counts['not_supplied']} not supplied "
                f"of {counts['nominal']} expected slots across 2016-2026. Source proof unknown."
            )
    d = report["diagnostics"]
    if ocr_preview:
        print(f"Regions: {d['ocr_unprocessed']} unprocessed. See ocr-preview.json for manual comparison only.")
    else:
        print(f"Regions: {d['nonblank_unresolved']} unresolved, {d['blank']} blank. See review.json.")
    return 0


def cmd_verify(a) -> int:
    files = sorted((a.out / "md").rglob("*.md"))
    total = 0
    for fpath in files:
        text = fpath.read_text(encoding="utf-8")
        mine = [i for i in a.ids if f"id: {i}\n" in text]
        if mine:
            total += verify_questions(fpath, mine)
    print(f"verified {total} question(s)")
    return 0


def cmd_ingest_keys(a) -> int:
    if not a.booklet or not a.binding:
        raise KeyError_("Physical booklet and owner-reviewed binding required; no answers modified.")
    doc = load_md(a.md.read_text(encoding="utf-8"))
    try:
        with a.binding.open("r", encoding="utf-8") as file:
            binding = file.read(8193)
    except (OSError, UnicodeError):
        raise KeyError_("Owner-reviewed binding unavailable.") from None
    review = review_key_binding(doc, a.booklet, a.pdf, binding)
    if a.url and a.url != review["key_url"]:
        raise KeyError_("Legacy URL differs from reviewed key URL.")
    print(f"metadata-only review: {review['answer_rows']} candidate rows for series {review['series']}; no answers modified")
    return 0


def cmd_ingest_syllabus(a) -> int:
    pages = extract_pdf(a.pdf)
    sha = hashlib.sha256(a.pdf.read_bytes()).hexdigest()
    dest = a.out / "syllabus" / (a.pdf.stem + ".md")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(syllabus_to_md(pages, title=a.title, source_url=a.url, sha256=sha,
                                   retrieved_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())),
                    encoding="utf-8", newline="\n")
    print("wrote", dest)
    return 0


def cmd_run(a) -> int:
    for step in (cmd_fetch, cmd_extract, cmd_parse, cmd_repair):
        step(a)
    rc = cmd_validate(a)
    cmd_review(a)
    return rc


def _guarded(fn, a) -> int:
    import httpx

    from pyq.fetch import FetchError, StructureChangedError

    try:
        return fn(a)
    except httpx.HTTPError as e:
        print(f"network error: {e}. Is the host allowed by your network policy? Nothing was downloaded.", file=sys.stderr)
    except StructureChangedError as e:
        print(f"page structure changed: {e}. A snapshot was saved under snapshots/; fix parse_listing.", file=sys.stderr)
    except PermissionError as e:
        print(f"blocked by robots.txt: {e}", file=sys.stderr)
    except KeyError_ as e:
        print(f"key review refused: {e}", file=sys.stderr)
    except LocalBookletError as e:
        print(f"local booklet review refused: {e}", file=sys.stderr)
    except FetchError as e:
        print(f"fetch failed: {e}", file=sys.stderr)
    return 2


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="pyq", description="Official UPSC PYQ dataset pipeline")
    p.add_argument("--out", type=Path, default=DEFAULT_OUT)
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn in (("fetch", cmd_fetch), ("extract", cmd_extract), ("parse", cmd_parse), ("repair", cmd_repair),
                     ("validate", cmd_validate), ("review", cmd_review), ("run", cmd_run)):
        sp = sub.add_parser(name)
        sp.add_argument("--delay", type=float, default=2.0, help="seconds between requests (min 2.0 recommended)")
        sp.add_argument("--ocr", action="store_true")
        sp.add_argument("--only", default=None, help="extract only files whose path contains this, e.g. 2024/prelims")
        sp.add_argument("--seed", type=int, default=13)
        sp.add_argument("--fraction", type=float, default=0.10)
        sp.set_defaults(fn=fn)
    sp = sub.add_parser("review-local-booklet", help="Prepare a private draft from an authorized local PDF")
    sp.add_argument("pdf", type=Path, help="Your existing, authorized official PDF copy")
    sp.add_argument("--year", type=int, required=True)
    sp.add_argument("--paper", choices=["gs-paper-1", "csat"], required=True)
    sp.add_argument("--review-dir", type=Path, required=True, help="New private directory outside any git checkout")
    sp.add_argument("--authorized-local-copy", action="store_true", help="Confirm local processing is authorized")
    sp.add_argument(
        "--nominal-coverage", action="store_true",
        help="Show 2016-2026 nominal counts for this run only, separately for English and Hindi.",
    )
    ocr_mode = sp.add_mutually_exclusive_group()
    ocr_mode.add_argument("--ocr", action="store_true", help="Preview locally with installed English and Hindi OCR")
    ocr_mode.add_argument(
        "--ocr-english", action="store_true", help="Preview English only with installed English OCR",
    )
    sp.set_defaults(fn=cmd_review_local_booklet)
    sp = sub.add_parser("verify")
    sp.add_argument("ids", nargs="+")
    sp.set_defaults(fn=cmd_verify)
    sp = sub.add_parser("ingest-keys")
    sp.add_argument("md", type=Path)
    sp.add_argument("pdf", type=Path)
    sp.add_argument("--url", help="Legacy argument; does not authorize answer application")
    sp.add_argument("--booklet", type=Path, help="Exact local physical booklet PDF")
    sp.add_argument("--binding", type=Path, help="Owner-reviewed final-key source binding JSON")
    sp.set_defaults(fn=cmd_ingest_keys)
    sp = sub.add_parser("ingest-syllabus")
    sp.add_argument("pdf", type=Path)
    sp.add_argument("--url", required=True)
    sp.add_argument("--title", required=True)
    sp.set_defaults(fn=cmd_ingest_syllabus)
    a = p.parse_args(argv)
    return _guarded(a.fn, a)


if __name__ == "__main__":
    sys.exit(main())
