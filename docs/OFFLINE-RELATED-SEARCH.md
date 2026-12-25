# Offline related passage search

In **Ask your books**, type a question and choose **Find related passages offline**.
This is a separate, unsaved search. It does not call Study AI, pass a chat to a
model, or treat similarity as evidence for an answer. The ordinary **Ask**
button and the study agent's workflow are unchanged.

Keyword search and a small curated set of exact Hindi–English concept names
work without any model. Results link to their own indexed source edition; the
PDF reader still verifies the source before opening. Related search does not
request a sentence highlight. An OCR-only, missing or changed source does not
become a verified citation.

## Optional local word-vector table

An owner who already has rights to an aligned multilingual static embedding
set can export a **small, study-focused subset** as version-1 UTF-8 JSON. Point
the JARVIS sidecar's launch environment at the absolute path with
`JARVIS_LOCAL_WORD_VECTORS`. This is an opt-in developer setup, not a model
installer or an API key. The request cannot choose the path. No model, runtime,
or data is downloaded. The example below is synthetic, not trained weights:

```json
{"version":1,"vectors":{"rainwater":[1,0],"जलसंचय":[1,0],"volcano":[0,1]}}
```

Keys must be single normalized tokens (casefolded, Latin accents folded,
Devanagari signs retained). Every value has the same 2–256 dimensions, finite
numeric entries in ±1,000,000, and nonzero norm. No duplicate keys are allowed.
The regular local file must be at most 4 MiB and contain at most 8,192 tokens.
The app reads it only on explicit offline related search; no inputs or
embeddings are sent or persisted.

If enabled, passages outside the direct keyword/concept matches are ranked by
cosine similarity of normalized mean word vectors. The comparison is bounded
to libraries with at most 512 indexed chunks, text up to 4,096 characters per
chunk and 128 distinct words per vector. A query with too few known words,
invalid model, or larger corpus falls back to keywords and curated concepts
with a note. The on-screen fingerprint identifies the bytes used, not an
endorsement of the model. The 0.65 display threshold is a heuristic, not
calibrated confidence. The targeted tests show synthetic cross-language
retrieval and refusal, not broad multilingual accuracy, a Windows latency
benchmark, or an evaluated replacement for ordinary Ask.

## Search one PDF or a page range

**Choose PDF pages** limits all three retrieval routes to one selected
text-native PDF edition and an inclusive range of up to 64 pages. This can
keep vector comparison available even when the full library exceeds 512
chunks. Normal Ask is disabled while the scope is open. **Clear PDF scope**
restores the previous whole-library options. On a large library the selector
shows the 100 newest eligible indexed PDFs and says when older books were
omitted.

The sidecar binds the request to the selected edition fingerprint. Before
showing excerpts it reads and verifies the local PDF (up to 32 MiB), then
checks each retained excerpt against that byte snapshot's actual PDF page.
If a file is missing, changed, too large, or cannot be verified as local, the
scoped search refuses it rather than falling back to a different book. Opening
a result still repeats the reader's existing checks. A pending recall check
blocks the offline search and scope picker.
