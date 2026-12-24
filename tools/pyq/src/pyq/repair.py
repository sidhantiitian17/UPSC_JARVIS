"""Cut failed Prelims records again from the raw text already in the dataset. Works without the PDFs.

The rules live in the app (apps/sidecar/src/jarvis/pyq/segment.py, standard library only) so that this command
and the app's own repair always agree.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from collections import Counter
from pathlib import Path

from pyq.manifest import load_manifest
from pyq.models import EXPECTED_COUNTS, PaperDoc, Question, make_id
from pyq.render import load_md, render_md
from pyq.validate import coverage_report

SEGMENT_PATH = Path(os.environ.get(
    "PYQ_SEGMENT", Path(__file__).resolve().parents[4] / "apps/sidecar/src/jarvis/pyq/segment.py"))


def _load_segment():
    spec = importlib.util.spec_from_file_location("jarvis_pyq_segment", SEGMENT_PATH)
    if spec is None or spec.loader is None:
        raise FileNotFoundError(SEGMENT_PATH)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


segment = _load_segment()


def _open(q: Question) -> bool:
    """Failed, or recovered earlier under a number that is still not certain."""
    return q.status == "failed" or (q.status == "parsed" and bool(segment.NUMBER_FLAGS & set(q.review_flags)))


def repair_doc(doc: PaperDoc) -> PaperDoc:
    year, paper = doc.meta["year"], doc.meta["paper"]
    marks = next((q.marks for q in doc.questions if q.marks is not None), None)
    fixed = [q for q in doc.questions if not _open(q)]
    blocks = [segment.Block(q.number, q.page, q.raw_text) for q in doc.questions if _open(q)]
    questions = list(fixed)
    for s in segment.repair_paper(blocks, {q.number for q in fixed}, EXPECTED_COUNTS[("prelims", paper)]):
        questions.append(Question(
            id=make_id("prelims", year, paper, s.number), phase="prelims", year=year, paper=paper, number=s.number,
            page=s.page, stem=s.stem, options=dict(zip("abcd", s.options, strict=False)), marks=marks,
            status="parsed" if s.parsed else "failed", raw_text=s.raw, review_flags=list(s.flags)))
    return PaperDoc(doc.meta, sorted(questions, key=lambda q: q.number))


def _counts(doc: PaperDoc) -> Counter:
    return Counter("failed" if q.status == "failed" else "parsed" for q in doc.questions)


def repair_all(out: Path) -> dict[str, dict[str, int]]:
    """Repair every Prelims file until nothing changes, then write reports/repair.md with the counts.
    The counts from before the first repair are kept in reports/repair.json."""
    reports = out / "reports"
    reports.mkdir(parents=True, exist_ok=True)
    ledger = reports / "repair.json"
    first = json.loads(ledger.read_text(encoding="utf-8")) if ledger.exists() else {}
    rows: dict[str, tuple[dict, Counter, Counter]] = {}
    for path in sorted((out / "md" / "prelims").rglob("*.md")):
        text = path.read_text(encoding="utf-8")
        doc = load_md(text)
        now = _counts(doc)
        start = Counter(first.setdefault(doc.key(), {"parsed": now["parsed"], "failed": now["failed"]}))
        for _ in range(5):
            repaired = render_md(repair_doc(doc))
            if repaired == text:
                break
            text, doc = repaired, load_md(repaired)
        path.write_text(text, encoding="utf-8", newline="\n")
        rows[doc.key()] = (doc.meta, start, _counts(doc))
    before, after = Counter(parsed=0, failed=0), Counter(parsed=0, failed=0)
    lines = ["# PYQ repair report", "",
             "Failed records cut again from their stored raw text. No word, option or answer was filled in.", "",
             "| year | paper | parsed before | failed before | parsed after | failed after |",
             "|---|---|---|---|---|---|"]
    for meta, start, end in rows.values():
        before.update(start)
        after.update(end)
        lines.append(f"| {meta['year']} | {meta['paper']} | {start['parsed']} | {start['failed']} | "
                     f"{end['parsed']} | {end['failed']} |")
    lines.append(f"| all | all | {before['parsed']} | {before['failed']} | {after['parsed']} | {after['failed']} |")
    lines += ["", "A failed record that held several questions is now one record per question, so the total can grow.",
              "Every recovered question still needs a check against the booklet before it can be verified."]
    (reports / "repair.md").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    ledger.write_text(json.dumps(first, indent=1, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    docs = [load_md(p.read_text(encoding="utf-8")) for p in sorted((out / "md").rglob("*.md"))]
    (reports / "coverage.md").write_text(coverage_report(docs, load_manifest(out / "manifest.jsonl")),
                                         encoding="utf-8", newline="\n")
    return {"before": dict(before), "after": dict(after)}
