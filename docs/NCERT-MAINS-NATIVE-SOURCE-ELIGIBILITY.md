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

A narrowly scoped renderer panel is available on selected saved official GS-I
question-bank rows. It opens only on a request by the user, resolves the saved
local paper association, refuses scans and unsupported question identities,
and accepts an explicitly entered bounded crop. The app asks the same local
service to display the exact grayscale raster as an ephemeral PNG via
`POST /ncert-tags/mains-native-source-crop`. The service freshly replays the
source check and challenge; its PNG is an encoding of the exact raster bytes,
not a second approximate renderer. It is bounded to two million pixels and
not saved. The renderer checks the matching challenge/raster digest, image
format, dimensions and PNG byte hash, waits for image load, and presents the
saved prompt alongside the full challenge. It requires a checkbox and
separate affirmative button. Geometry edits, question replacement, closure,
recall gate and privacy transition invalidate the local UI state. No source
image is sent outside the local app.

No saved owner comparison, actual NCERT quote preview, OCR-trust path,
owner flags, or import capability is supplied by this patch. The success status
is **candidate-preview eligibility**, not matching to NCERT, answer correctness,
source authenticity, or owner verification. No real corpus was exercised.
Scanned, Q20, subpart, continuation, rotated/nonzero page frame and unsupported
layouts remain held. This is deliberately narrower than all Mains.

Testing uses invented PDFs only and mocks the historical catalogue pin to an
invented fixture. Actual local PDF bytes, native text extraction, geometry and
grayscale rendering are exercised. Native Windows and false-positive rate on
real exam scans have not been tested.
