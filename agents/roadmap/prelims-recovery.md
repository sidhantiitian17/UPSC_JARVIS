# WU-P04-605: Bundled Prelims repair — ready-for-review

On a **copy** of datasets/pyq, run from tools/pyq:
`uv run python -m pyq --out <copy> repair`. Import its md folder.
No new downloads, verification or keys on import. The existing in-app reread
uses a saved text layer only; scanned booklets need OCR or owner transcription.

| Copy | Parsed before → after | Failed | Missing | Verified |
|---|---:|---:|---:|---:|
| 2025 GS | 75 → 78 | 15 → 12 | 10 → 10 | 0 |
| 2025 CSAT | 31 → 33 | 36 → 34 | 13 → 13 | 0 |
| All 22 | 1062 → 1097 | 550 → 518 | 368 → 365 | 0 |

Re-running repair left the Markdown unchanged. Continuity validation still fails
on 21 incomplete papers. Counts indicate segmentation only, not accurate OCR.
No edits to the committed corpus or raw PDFs.

Downloaded locally and compared against the pins:

- [2025 GS I](https://www.upsc.gov.in/uploads/2026/07/QP-CSP-25-GENERAL-STUDIES-PAPER-I-26052025.pdf) SHA256 `740c5046d191db8e3a10beb053ea369c581d1ca97d0629b80b42c8982b29a98b`. Page 3 Q1: OCR reads “Il.” for “II.”
- [2025 CSAT](https://www.upsc.gov.in/uploads/2026/07/QP-CSP-25-GENERAL-STUDIES-PAPER-II-26052025-1.pdf) SHA256 `3460ec564c041873eda241230f8e8b1db3ac2c5d46c71986d9455f267e029eb6`. Page 15 Q23(b): OCR omits “ensures”.

Both scans lack readable text. Linux Electron opened the CSAT booklet, gated comparison,
and refused a scan reread without changing counts. The app checks edition and page;
the owner must compare wording, number and option order, save, then separately mark verified.
No automatic semantic comparison, legacy verification migration or custom corpus policy change.

## WU-P04-605a — ready-for-review
Treat the exact current UPSC download URL as an alias for the original bundled citation.
Keep the same edition digest check and preserve the supplied citation. The 2025 GS
regression reproduced HTTP 422 before the fix; all 90 records import after it.
Empty-bank reread previously allowed review without a saved page (HTTP 200).
Both aliases now require the cached page and owner comparison. A matching pin
alone triggers the gate but cannot substitute for an exact official URL.
