# Paired terminal option overlay (review-only)

The helper accepts exactly two terminal lines with labels a,b then c,d.
The caller supplies independently inspected single-question, non-table
geometry, exact source and crop digests, raw string digest and raw label
span offsets. Verify provenance outside this helper. Geometry boxes are
full-option rectangles in crop coordinates, integer and bounded; pairs
must be side-by-side and rows non-overlapping. Spans are Unicode
character offsets into the exact raw OCR string (not UTF-8 byte offsets).
They include each label and its payload, excluding presentation spaces
between options and at line endings.

This overlay cannot authenticate inspection, fix missing labels or text
errors, recover a table, detect every footer or prove transcription
accuracy. Rejected or ambiguous records remain unresolved. Keep any
accepted overlay separate from original raw OCR evidence and its gate.
Never count overlays as historical machine passes or owner-verification.
Independent visual comparison remains required before any later use.

All included tests use invented inputs. No live OCR or GPU tested.
