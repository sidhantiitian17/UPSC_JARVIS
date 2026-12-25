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

## Prepared whole-library index (next wave)

If the unscoped corpus is too large for the synchronous 512-chunk comparison,
choose **Check local vector index**, then **Prepare next local batch**. This
action explicitly processes up to 256 native PDF paragraphs. Repeat until
the status shows complete. The prepared index supports at most 25,000 native
indexed paragraphs, stores compact float32 vectors and source/edition hashes
in SQLite, and ranks via a bounded streaming scan (six leading candidates,
not an in-memory corpus matrix). Oversized or unknown-vocabulary paragraphs
get null receipts; the status separates processed paragraphs from actual
vectors. Scans and other non-native material are not part of the prepared
vector corpus.

Partial preparation does not authorize partial-vector search. The current
model fingerprint, encoder revision, exact source identity and generation
must match throughout. A chunk insert/edit/delete or document edition,
kind, scanned flag or path update invalidates readiness. The next explicit
batch processes missing receipts rather than re-embedding unaffected rows.
A different model or encoder revision requires complete preparation again.
The displayed whole-library index results repeat byte/paragraph checks on
native PDF finalists within a 32 MiB aggregate file-read budget: inaccessible,
changed, non-native or unverified excerpts are omitted, not substituted or
silently presented as verified evidence. The count is indexed text coverage,
not a claim every underlying external PDF is currently accessible.

The index persists only on this machine; it contains no raw extracts or
questions, but vectors are derived from local book text. Delete it through
the **Local related-search vectors** privacy category. Library deletion also
clears it. These are logical deletions, not forensic disk erasure; old
physical database copies may still contain derivatives. Portable study
backup sanitization treats both tables as transient, rebuildable records.
A stale prepare revision after privacy erase, another indexing request, or
a library/model change is refused. Preparation is synchronous per bounded
batch, not a worker that can silently continue or recreate erased data.
Scoped PDF search remains an independent small-range option.

### Offline synthetic performance fixture

From `apps/sidecar` with development dependencies installed:

```
python -m scripts.benchmark_related_index
```

The fixture creates 50 small original synthetic PDFs, 20 single-paragraph
pages per PDF (exactly 1,000 native chunks), a 128-dimensional deterministic
word-vector table with just three artificial vectors, and seven warm
retrieval runs. It separately measures PDF ingest, index preparation,
incremental add, SQLite file growth and process peak RSS, plus a deterministic
expected-hit assertion. No authorized source corpus, real embeddings, live
AI, public data downloads, or real accuracy claims are involved. Linux
peak RSS is process-wide high-water memory; Windows reports unmeasured,
not an invented equivalent. This is a repeatable local retrieval pipeline
fixture, not a native desktop latency benchmark.

### Sealed English / Hindi / Hinglish quality evaluation (not yet run)

1. Acquire only owner-authorized source PDF editions, locally. Freeze the
   actual source snapshot digest (ordered document/chunk/source digests),
   query list, model+tokenizer+encoder digests, parser and ranking rules
   before scoring. Keep query text and books on the owner's machine.
2. Use a private reviewer file with one row per query: opaque `query_id`,
   language bucket (`en`, `hi`, `hinglish`), source/topic-family group,
   owner-authored question, a reviewed list of relevant source edition
   fingerprints + page + exact chunk/source digests + relevance grade
   (0 irrelevant, 1 useful, 2 direct), intentional no-answer marker and
   reviewer identity alias. The labeler sees source material but no
   model predictions. Two reviewers adjudicate disagreements first.
   No generated guesses are used as gold evidence.
3. Pre-split by source/topic-family groups before any tuning, including
   translated/paraphrased variants in the same group. Aim for at least
   20 independent reviewed held-out query groups in each language, plus
   a separately reported subset of genuinely absent answers. Keep the
   entire held-out manifest and its SHA-256 inaccessible to tuning.
   Pre-register thresholds and top-k before model selection.
4. Run existing lexical retrieval, lexical+curated aliases, and a
   candidate's local hybrid pipeline on the same frozen available
   candidate universe. Count only matches to actual labeled
   edition/page/chunk IDs; changed, duplicate or unverified excerpts
   are not correct hits. Include missing results in denominators.
   Report recall@5, precision@5, MRR@5, coverage and no-answer false
   retrieval rate by language and group; use language-balanced macro
   aggregates and grouped uncertainty intervals. Distinguish retrieval
   from a verified or correct answer, particularly on absent-answer items.
   Report local build/query latency, RAM/disk and candidate/model coverage
   separately. Preserve all predeclared failures and abstentions; never
   pick best runs or adjust the sealed test after seeing scores.
5. Publish only aggregate metrics, counts, configuration digests and
   limitations (not book passages, questions, labels or personal paths).
   No such human-labeled evaluation exists yet; the synthetic fixture does
   not satisfy it.

Model shortlist for an independently authorized future local encoder:
[intfloat/multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small)
(MIT, 384 dimensions, 512-token limit, trained for multilingual retrieval;
[official ONNX files](https://huggingface.co/intfloat/multilingual-e5-small/tree/main/onnx):
470 MB FP32, 118 MB qint8 AVX512-VNNI, which requires compatible CPU features);
[sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)
(Apache-2.0, 384 dimensions; [official ONNX files](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2/tree/main/onnx):
470 MB FP32, 118 MB quint8 AVX2 among listed variants). File sizes are model
publisher metadata, not measured memory. Both require a separately approved
local runtime/tokenizer adapter and suitable hardware; neither is compatible
with the current compact static word-vector JSON directly, installed,
downloaded or validated on the owner's Windows PC. Hinglish relevance of
either model is unverified here.

#### Measured fixture result (Linux x86_64, 25 Dec 2026)

One run of the committed harness, with the fixed corpus and seven warm
queries above, measured:

| Measurement | Observed |
|---|---:|
| Native-PDF ingest | 320.39 ms |
| Prepare 1,000 synthetic vectors | 148.56 ms |
| Batch sizes | 256, 256, 256, 232 |
| SQLite file growth after WAL checkpoint | 811,008 bytes |
| Warm query median | 44.41 ms |
| Warm query p95 (nearest rank, n=7) | 50.06 ms |
| Add one native paragraph and prepare | 7.37 ms (1 computed) |
| Delete that paragraph, then prepare | 0 computed |
| Process peak RSS before fixture | 32,620,544 bytes |
| Process peak RSS after fixture | 38,113,280 bytes |

Raw query durations (ms): 44.34, 46.80, 44.41, 50.06, 44.68, 40.61, 41.14.
Every query asserted the same synthetic final-book target and rechecked that
source's actual PDF bytes and text. These deliberately separable artificial
vectors demonstrate storage/indexing mechanics only. The memory counters
are cumulative process high-water values, not isolated model allocation.
Do not extrapolate results to trained embeddings, Windows or real accuracy.

Float32 receipts additionally carry an integrity checksum over the model
fingerprint, exact source digest and vector bytes; malformed/corrupt/swapped
cached vector blobs are refused. This is a consistency check, not
cryptographic authenticity against a writer who can rewrite the entire local
database. Stop preparing simply by not requesting another batch; a discrete
batch is not interrupted mid-transaction. A privacy erase after that batch
clears its records, and a delayed request carrying an older revision cannot
publish new records.
