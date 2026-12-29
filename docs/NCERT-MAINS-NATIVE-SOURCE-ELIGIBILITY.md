# NCERT Mains local native-source eligibility (draft backend)

The original /ncert-tags/mains-receipt-diagnostic contract stays held for external OCR receipts.
A caller-supplied OCR or image digest is not trusted.

This additive backend only checks an already owner-imported, revision-zero,
whole English GS-I question (2016–2026, printed Q1–19, explicit null subpart).
The saved local historical association, original regular local PDF bytes and
the packaged historical SHA must match. It tolerates no edited text, fallback
edition, unsupported layout, ambiguous same-page boundary, scan-only page, mixed
crop, or clipped glyph. It verifies the native crop against a unique explicit
printed number, full saved prompt, printed limit and marks, and the next question
on the same source page. It hashes the actual native crop prompt and a bounded
PDFium grayscale raster of the same source bytes. The raster hash is not OCR
and is not the prior remote RGB digest.

`POST /ncert-tags/mains-native-source-preflight` returns metadata only;
eligible_for_candidate_preview is false. The second request to
`POST /ncert-tags/mains-native-source-confirm` must affirmatively set confirmed
and supply the exact challenge digest. It recalculates all source proofs and
fails closed if changed. The challenge is a consistency receipt, not a
signature or proof of actual human review.

The frontend caller must display the exact original local crop and prompt to a
human and require an explicit click before requesting confirmation. No renderer
workflow, saved owner comparison, actual NCERT quote preview, OCR-trust path,
owner flags, or import capability is supplied by this patch. The success status
is **candidate-preview eligibility**, not matching to NCERT, answer correctness,
source authenticity, or owner verification. No real corpus was exercised.
Scanned, Q20, subpart, continuation, rotated/nonzero page frame and unsupported
layouts remain held. This is deliberately narrower than all Mains.

Testing uses invented PDFs only and mocks the historical catalogue pin to an
invented fixture. Actual local PDF bytes, native text extraction, geometry and
grayscale rendering are exercised. Native Windows and false-positive rate on
real exam scans have not been tested.
