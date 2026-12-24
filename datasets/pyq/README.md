# datasets/pyq

Spec: `docs/07-PYQ-DATASET.md`. Raw PDFs and generated Markdown are **gitignored** (public repo). `manifest.jsonl` is tracked once WU-P00-001 runs.

## Commands (from `tools/pyq`)

```bash
uv sync
uv run pyq --out ../../datasets/pyq run        # fetch -> extract -> parse -> repair -> validate -> review sample
uv run pyq --out ../../datasets/pyq run --ocr  # the same for scanned booklets
uv run pyq --out ../../datasets/pyq repair     # only cut failed records again, no PDFs needed
uv run pyq --out ../../datasets/pyq verify PRE-2024-GS1-001 PRE-2024-GS1-002
```

Raw PDFs and snapshots stay gitignored. Generated md/keys/syllabus/reports are committed (owner opt-in; see `docs/07-PYQ-DATASET.md` section 3).

`repair` never fills in a word, option, number or answer. Counts before and after are in `reports/repair.md`. A recovered question keeps its raw text, and the app holds it out of verification and scoring until the owner has compared it with the booklet.
