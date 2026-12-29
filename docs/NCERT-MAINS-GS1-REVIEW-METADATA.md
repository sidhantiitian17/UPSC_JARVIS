# English Mains GS-I metadata viewer

The Study screen includes a separate auto-discovered **Mains GS-I / GS-IV · private review
metadata (English)** panel. Open one local JSON receipt explicitly. This is a
metadata-only view, not a source or tagging workflow.

Eight observed GS-I English semantic receipt schema versions are accepted,
restricted to their declared 2020, 2021, 2025, 2026 scope. The parser is closed
to unknown shape, duplicate JSON keys, duplicate candidate identities, conflicting
source/edition/anchor identity, malformed digests, contradictory counts or flags,
non-English editions, out-of-range printed numbers and oversized files/rows.
Fields called question_id in these receipts are printed exam question numbers,
not app database IDs. Stored scope/label/reason text is untrusted; free-text
reasons and scopes are not rendered. D is partial proposition support, T is
context only, R is rejected, and U is unresolved/held. Counts are within one
receipt, not corpus coverage. Cross-receipt records are not merged or deduplicated.

The viewer displays declared metadata and digests only; it does not authenticate
their source, contact Drive, call the sidecar, open a Reader or source PDF,
generate highlights, write local storage, set flags, import, or correlate to
an app question row. New file selection, clear, recall gate or privacy transition
invalidates prior view and late file reads.

Actual linking requires independent local proof of the original question
identity/revision, source page/crop/transcript and exact NCERT page/paragraph
binding. These receipts alone do not supply that proof. GS-II/GS-III, GS-I subparts, other GS-I years/schemas and scanned question provenance remain unsupported. The separately scoped [GS-IV EN24 metadata](NCERT-MAINS-GS4-REVIEW-METADATA.md) view does not establish scanned source proof or make a tag saveable. The existing Prelims receipt/parser is unchanged.

Tests use invented receipt metadata. No PDFs, source texts, real question
identities or private receipts are committed. Hosted CI, native Windows and
actual application import/preview remain untested/out of scope.
