# datasets/syllabus

`cse-2026-mains.md` is the owner-supplied syllabus compilation (GS-I to GS-IV and Sociology) as Markdown, with provenance
and the SHA-256 of the source PDF. The PDF itself is not committed.

`config/syllabus/*.yaml` for GS-I..IV and Sociology is generated from it:

```bash
cd apps/sidecar
uv run python -m jarvis.syllabus.importer ../../datasets/syllabus/cse-2026-mains.md ../../config/syllabus
```

Generated nodes use `source: owner` and `reviewed: false` until the owner has checked them against the UPSC notification.
The compilation does not cover Prelims, CSAT and Essay. Their headings in `config/syllabus` are UPSC's own lines, taken from
the 2026 notice (`source: official`); what hangs under them is an assistant-written draft.

`apps/sidecar/src/jarvis/syllabus/official-cse-2026.yaml` holds every line as UPSC prints it and names the microthemes for each
part of it. `tests/test_syllabus_official.py` fails when a line has none. `official-comparison.md` is the comparison of 2026-12-26.
When UPSC changes a line in a new notice, change it there first: the test then shows what is missing.

`draft-microthemes.yaml` holds an assistant-written, finer breakdown (micro-themes, concepts, thinkers) that the generator
hangs under those nodes as `source: draft`, `reviewed: false`. The breakdown of Prelims, CSAT and Essay is written directly in
`config/syllabus/prelims.yaml` and `essay.yaml`. It is not UPSC wording: the owner checks it node by node in the app.
