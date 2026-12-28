# Reconstructed NCERT local suggestion pilot

This is a new minimal recovery checkpoint, not the earlier, lost combined worktree.
It sends no NCERT or question content to a remote model, downloads no books, and never
publishes a verified flag or answer. Choose a privately authorized imported native-text
PDF and one local Prelims paper in the Study panel. Load its metadata-only question
roster; select at most 100 questions; preview same-script lexical suggestions; explicitly
approve the metadata-only save. Reopen a current saved tag only after local exact source
reproof, and choose the built-in Reader handoff to highlight the checked passage.
A tentative suggestion is not proof of an examiner's source or a complete corpus.
Unprocessed/uncertain rows must not be treated as absent from NCERT.

This checkpoint is deliberately bounded to unique GS-I matches, at most 512 indexed
chunks in one local edition; ambiguous, missing, unsupported, scanned, reported or stale
material is not a confirmed source. Full question display is conditional on a matching pinned local official booklet page and
an exact native question/choices boundary or an existing owner comparison receipt. It
shows prompt and choices only, never an answer. A bounded page-overlay proof endpoint
is available; the ordinary Reader margin mount is a separate integration. Actual official corpus imports,
Mains, multi-book batch scheduling, ordinary Reader margin mount, semantic ranking,
manifest acquisition, native Windows/Electron and real relevance accuracy are not restored
by this pilot. Original PDFs are untouched and tags are private to the current profile.

The standard frozen cloud development dependencies have been restored without changing
lockfiles. Native-proof, matcher, service and privacy regressions passed on the first
recovered checkpoint; the expanded source-proof and renderer gates remain separate.
Do not mark release-ready from this checkpoint.

## Private V6.1 candidate receipt preview (read-only)

The Study NCERT panel can also preview one private candidate in the ordinary
Reader using the existing checked-passage handoff. Import the authorized
original chapter PDF and the local GS-I question first. Choose that PDF and
exactly one local roster question explicitly. Paste one compact **metadata-only**
JSON object (for a row `q` and one of its `matches` entries `m`, take these keys):

| Compact key | Source in the private candidate receipt |
| --- | --- |
| external_question_id | q.question_id |
| version_origin | q.version_origin |
| question_text_sha256 | q.question_text_sha256 |
| question_version_id | q.question_version_id |
| query_sha256 | q.query_sha256 |
| paper_sha256 | q.source_pdf_sha256 |
| question_page | q.source_pdf_page |
| pdf_sha256 | m.paragraph.pdf_sha256 |
| page | m.paragraph.page |
| paragraph_text_sha256 | m.paragraph.text_sha256 |

The panel accepts exactly these ten fields. The origin must be a short ASCII identifier
starting with a letter or digit and using only letters, digits, underscore, dot, colon or hyphen.
No question text, passage text, file paths, external bounding boxes, or
reviewed/verified flags are accepted by this API. This is not bulk import.
The selected local question is explicitly mapped, never resolved just by
year/number: the full current stem and all four ordered choices must hash
to the same candidate query after the private index's normalization, and the
existing `checked_question` service must establish native or owner-compared local
transcription for the exact pinned paper bytes and page. External version ID
self-consistency is checked, not treated as a source signature or the app revision.
The full app-row revision is separately returned; an optional
`expected_app_revision` can fence a repeat preview. A matching query does not
prove every character of the external, raw OCR transcription.

The local chapter PDF SHA and page are verified against freshly read local
bytes. A bounded exact token-span search uses the normalized paragraph text SHA
only, with no external text or geometry. The matching page span must be unique
and wholly covered by one to three exact current indexed chunks. Reader re-proves both the
receipt and app revision on opening, measures the selected text rather than the
whole chunk, and refuses unmeasurable/ambiguous text-layer geometry.
Unbounded, noncontiguous, stale, unsupported, scanned-uncompared or ambiguous
sources fail closed; the source span remains a tentative relevance candidate.
No local tag or verified status is written, and no model or network is used.
This does not mount automatic page-margin tags or solve the corpus/OCR proof gap.

### Bounded exact multi-chunk spans

The metadata-only preview supports a unique normalized word-bound hash match
within a native local chapter page, up to 1,800 raw and normalized characters.
If the exact span crosses two or three actual indexed chunks, every member
must match its original local page text and source PDF bytes exactly, in
consecutive ordinal order, with only whitespace between members. Overlap,
missing content, duplicate matches, more than three chunks, or a budget
exhaustion refuse rather than guess. The existing first passage remains a
real indexed chunk, not a synthetic merged chunk. A separate checked span
contains the local exact quote, page offsets, every member's checked passage,
and a digest binding them. Reader rechecks the receipt and all span/member
proofs at opening, and measures the exact raw span in its own PDF text layer.
Missing or ambiguous local geometry yields no highlight. Existing one-chunk
passages and source semantics stay unchanged; no tag, score or reviewed
status is written. Reader position/time retain their normal behavior.
A local compatibility diagnostic is not semantic accuracy or native visual QA.
