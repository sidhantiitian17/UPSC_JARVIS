# Mains GS-I English NCERT receipt diagnostic

This is not usable candidate preview or a tagging implementation. It is an additive
read-only diagnostic at POST /ncert-tags/mains-receipt-diagnostic. It returns only
held metadata. The existing Prelims receipt protocol and recall gate are unchanged.

A Mains question imported after owner confirmation stores its source PDF hash,
page and printed question number, plus saved text and revision. The historical
archive association re-proves local PDF bytes against the packaged catalogue pin.
Neither proves that a particular English crop produced the saved prompt. The
current Mains bank has no trusted local binding of language, exact source geometry,
crop/frame digest and literal transcript. An externally supplied hash is not a
substitute. No book passage is read and no suggestion, save, highlight or owner
verification is produced by this diagnostic.

Future implementation must store and re-prove a separately authorized exact local
English source crop and literal source transcript, with version and source
digests bound to the original owner-imported unedited Mains row. Only then can the
existing exact Reader PDF page/span proof be reused. Do not reuse Prelims IDs or
fabricate MCQ options. Do not infer the language or question ID from proximity.

Synthetic tests only; no user profile, private records, source books, live OCR or
actual native app validation. Coverage remains tentative: this diagnostic proves
only that the endpoint stays held, not that any tagging coverage exists. The API
artifacts were regenerated with `pnpm --filter @jarvis/shared gen:api` (no diff
against the checkpoint artifacts) and the focused synthetic tests pass:
```
cd apps/sidecar
uv run --locked pytest tests/test_ncert_mains_receipt_diagnostic.py tests/test_ncert_private_receipt.py
```
Hosted full verification still decides merge readiness. Even after merge this
remains a fail-closed diagnostic only: no owner-verified or owner-reviewed flag
is set, and no candidate preview becomes available.
