> Recovery source checkpoint on actual default 43f17fb. Reuses remote reviewed
> #59 source, no local model files. Temporary migrations 0053/0054 follow the
> exact current migration 0052; renumber after pending #124 if needed.
> The previous cloud was lost: runtime dependencies are absent here. API
> contracts must be regenerated from the final integration tree and runtime
> tests rerun. Historical benchmark evidence below is not a new test result.
> No model download, activation or native release is performed.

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
batch is not interrupted mid-transaction. The explicit Prepare all local batches
control sequences these same bounded receipts while the screen is active. Stop
waits for the in-flight batch; its completed/remaining receipt stays visible,
and resume requires another owner click. Privacy/recall remount or failed CAS
stops future requests. On errors, check fresh status before resuming. A privacy erase after that batch
clears its records, and a delayed request carrying an older revision cannot
publish new records.

## Optional pinned ONNX CPU adapter (no automatic installation)

The separate ONNX adapter supports two **explicitly selected** official model
revisions. Do not combine this config with `JARVIS_LOCAL_WORD_VECTORS`; the
app refuses ambiguous configuration. Set `JARVIS_LOCAL_ONNX_MODEL` to a key
below, and `JARVIS_LOCAL_ONNX_DIR` to a local absolute directory containing
exactly the pinned graph renamed to `model.onnx` and `tokenizer.json`. ONNX
runtime, tokenizer and NumPy are optional local dependencies, not bundled or
auto-installed by JARVIS. No API key, model hub client or model download is
invoked by the app. On unsupported graph, checksum, CPU/runtime or I/O failure,
keyword and curated concept matches remain available. Do not expose model
folders to untrusted writers. Model code is never loaded from a repository.

| Explicit key | Official revision | Graph | License |
|---|---|---|---|
| `e5-small-fp32` | `614241f622f53c4eeff9890bdc4f31cfecc418b3` | `onnx/model.onnx` 470,268,510 bytes | MIT |
| `minilm-avx2-int8` | `e8f8c211226b894fcb81acc59f3b34ba3efd5f42` | `onnx/model_quint8_avx2.onnx` 118,453,870 bytes | Apache-2.0 |

Both produce 384-dimensional masked-mean normalized vectors. E5 prepends
`query: ` / `passage: ` per its published retrieval instructions and truncates
at 512 tokens; MiniLM uses no prefix and at most 128 tokens. The sidecar
has explicit 8-row batches for transformers and two CPU threads, no model
invocation before an owner-requested vector search/index action. Exact model
and tokenizer SHA-256, encoder revision and local runtime versions are part
of the cache identity. A forward migration widens the vector BLOB invariant
from 1024 to 1536 bytes without modifying the earlier migration or losing
valid old receipts. Downgrade drops the derived cache, not the library.
Prepared ranking still requires current generation and exact PDF proof. The
0.65 threshold and lexical-first ordering remain uncalibrated conservative
prototype policy; they are tested separately from raw model cosine ranking.
The owner selected E5-small (`e5-small-fp32`) as the recommended optional model,
with MiniLM as a lower-memory alternative. There is no automatic selection,
installation, activation or download: until explicitly configured, the app
uses keyword/concept retrieval by default. Hardware, installer and natural
UPSC retrieval quality require separate verification.

The cloud comparison was explicitly authorized, using official pinned files
only on a synthetic fixture. E5's official integer graph requires AVX512-VNNI;
this cloud CPU has AVX2 but not AVX512-VNNI, so the FP32 E5 file was used.
MiniLM uses the official AVX2 INT8 graph. Precision is therefore **not matched**;
no like-for-like quantization performance conclusion follows. Verified graph
and tokenizer SHA-256 pins are in `jarvis.ask.onnx_local.PINS`, with actual
sizes 17,082,730 bytes for E5 tokenizer, 9,081,518 for MiniLM tokenizer.
Test runtime: CPU `onnxruntime==1.23.2`, `tokenizers==0.22.1`, `numpy==2.2.6`.
The official model weights, tokenizer files, benchmark runtime and private
owner data are not checked into source control.

For reproducibility, the exact observed cloud-only Linux CPython 3.12 wheel
versions and SHA-256 hashes are saved in
`apps/sidecar/scripts/local-embeddings-cloud-cp312-lock.txt`. They are not a
Windows lock or app dependency. Reproduction requires the separate operator's
approved runtime and exact model files; no installation is performed by the
benchmark command or the sidecar.

### Frozen synthetic comparison, 25 December 2026

An independent test agent authored 1,000 fictional English passages in 50
books (20 pages each), 45 queries (15 English, 15 Hindi, 15 Hinglish), and
one held-back artificial relevance label for each question. The corpus,
questions, and labels were frozen before any outputs. The harness
`python -m scripts.evaluate_local_embeddings <fixture-dir> <model> <output>`
uses the real native-PDF import/SQLite pipeline; for the ONNX contenders pass
`--model-dir <local-pinned-files>`. It creates synthetic PDFs; exact text
checks normalize only PDF whitespace and straight/curly apostrophes. It then
requires current native-PDF byte/span proof for all app-ranked passages and
writes predictions without ever opening gold. The independent scorer checked
hashes and exact query/corpus rosters before scoring them, no retuning.

Frozen SHA-256 receipts:

- Passages: `578036f6945ccf90f4d2f119e90ee11140b1d123c08ee857b1144683c2a31006`
- Queries: `245e68acf106adf77d98ac430921c53b973156391e709fba3ad9983994e6fabf`
- Gold: `eb44ef7f4b6128f9efda28e0db53583ff7e5c9c7de974f6973793ea07aa29c13`
- Manifest: `3b32f006b9c6ce0a07ead015dfa9029701cda1b3ab2f5867054df78c086911e5`
- FTS5 predictions: `78de3341c6a4b6f0d1a6d86092c167ad593f3a6242f448cd313bcfb53288bd98`
- E5 predictions: `be69543fcc5e2164200c915cb2eff041632a094f456e33f3e20e6ef813f366a3`
- MiniLM predictions: `25d33e6a43a2dd769154fbc9f4464d87d781c9a2b13c71540a51ad5588bb29a0`

Actual app ranking (production FTS5 lexical or the existing thresholded hybrid;
Top1 and Top6 counts, not percentages of real educational answers):

| Contender | EN T1/T6 (n=15) | HI T1/T6 (n=15) | Hinglish T1/T6 (n=15) | Overall T1/T6 (n=45) | Empty results |
|---|---:|---:|---:|---:|---:|
| FTS5 lexical | 5/5 | 0/0 | 9/10 | 14/15 | 26 |
| E5-small FP32 | 8/15 | 14/15 | 13/15 | 35/45 | 0 |
| MiniLM AVX2 INT8 | 5/5 | 1/1 | 9/10 | 15/16 | 25 |

Raw cosine diagnostic (no 0.65 threshold or lexical-first priority): E5
37/45 Top1 and 45/45 Top6; MiniLM 27/45 Top1 and 34/45 Top6. Per language
raw Top1/Top6: E5 EN 11/15, HI 14/15, Hinglish 12/15; MiniLM EN 8/10, HI
10/13, Hinglish 9/11. Raw rankings always return up to six candidates and are
not calibrated answers. The fixed app floor filters many MiniLM matches;
this is not evidence that the model itself has no semantic capability. No
threshold was adjusted after labels were revealed.

One serial Linux x86_64 AVX2 (no AVX512-VNNI) cloud measurement, CPython 3.12,
2 CPU threads per model, actual pinned files and SQLite receipts:

| Measurement | FTS5 only | E5 FP32 | MiniLM INT8 AVX2 |
|---|---:|---:|---:|
| Model load | n/a | 12.62 s | 9.19 s |
| Index preparation (1,000 vectors) | n/a | 39.18 s | 25.30 s |
| Index DB growth | n/a | 2,048,000 B | 2,048,000 B |
| One added paragraph and prepare | n/a | 31.00 ms | 29.99 ms |
| App query median | 4.36 ms | 173.51 ms | 136.78 ms |
| App query p95 nearest rank, n=45 | 10.56 ms | 438.61 ms | 271.94 ms |
| Process high-water RSS | 38,715,392 B | 1,785,331,712 B | 730,849,280 B |

These are one host's measurements and not same-precision or controlled-load
comparisons; wall timings include app PDF source proof, but not HTTP or
Electron startup. RSS includes model load and process memory. The synthetic
corpus contains artificial entity-specific metadata negatives and no real
UPSC books; it cannot establish real educational accuracy or a Windows/phone
performance SLA. E5 performed best under the frozen production ranking on
this fixture, at higher memory/latency, and is the recommended optional
choice. No model is activated by default. Natural multilingual data and independent domain reviewers remain
release gates.

### Reproduce the frozen synthetic fixture and scorer

The source-safe original fictional fixture generator is preserved **byte for
byte** in `apps/sidecar/scripts/fixtures/synthetic_retrieval_v1.py.txt`; its
SHA-256 is `84ce91563313c430518d4561701f9d6306aa6307f1abaf30fbdcedcfa9fee167`.
It is a text copy so lint/formatters cannot silently change the frozen source.
It contains fictional labels and is **not** a new blind test after publication.
Use a new explicitly chosen local test directory; keep generated reports and
model artifacts outside the repository. From `apps/sidecar` with the local
bench runtime already present:

```sh
mkdir /absolute/local/new-retrieval-fixture
cp scripts/fixtures/synthetic_retrieval_v1.py.txt /absolute/local/new-retrieval-fixture/build_fixture.py
python /absolute/local/new-retrieval-fixture/build_fixture.py
python -m scripts.evaluate_local_embeddings /absolute/local/new-retrieval-fixture fts5 /absolute/local/new-retrieval-fixture/fts5-result.json
# Use one separately installed and SHA-pinned model directory if desired:
python -m scripts.evaluate_local_embeddings /absolute/local/new-retrieval-fixture e5-small-fp32 /absolute/local/new-retrieval-fixture/e5-result.json --model-dir /absolute/local/pinned-e5
# Preserve the printed prediction SHA-256 BEFORE opening gold:
python -m scripts.score_local_embeddings /absolute/local/new-retrieval-fixture /absolute/local/new-retrieval-fixture/e5-result.json FROZEN_PREDICTION_SHA256
```

The runner verifies input shape, bounds, unique opaque IDs and full page and
language rosters; file names are independent sequential local names, never
untrusted fixture identifiers. It hashes the exact parsed corpus/query bytes,
never reads gold before frozen predictions are written and uses exclusive fresh
output creation (would fail rather than overwrite an existing report or follow
an output symlink). The scorer validates frozen prediction/corpus/query hashes,
manifest and full candidate roster before reading gold. Regeneration verified
all five original source/corpus/query/gold/manifest hashes, the scorer exactly
reproduced the published scores from the original frozen reports, and a safe
filename FTS5 rerun reproduced all 45 ranked candidate lists unchanged.

Model file loading requires ordinary local paths, rejects mapped Windows
network drives before file I/O, and checks every ancestor for links/reparse
points before descending. This is a conservative path guard, not attestation
against concurrent privileged filesystem writers or remote POSIX mounts.
Synthetic Windows drive/reparse negatives and actual Linux filesystem link
negatives passed; native Windows model loading is not yet verified.

The first hosted Windows run exposed an important difference: Windows CRT
exclusive creation (`Path.open('xb')`) can follow a dangling final symlink,
even though it rejects an existing regular file. Prediction reports now use a
portable final `lstat` precheck and kernel-level exclusive no-follow creation:
POSIX `O_CREAT|O_EXCL|O_NOFOLLOW` (where available), and on Windows
[`CreateFileW`](https://learn.microsoft.com/windows/win32/api/fileapi/nf-fileapi-createfilew)
with `CREATE_NEW` and `FILE_FLAG_OPEN_REPARSE_POINT`. A returned Windows handle
is checked via `FileAttributeTagInfo` before transfer to the CRT descriptor;
reparse/directory or failed-conversion handles are closed without writing.
The original Windows failing test is unchanged, and added tests simulate a
late regular destination or dangling symlink between precheck and creation.
This fixes the identified issue; the new hosted Windows run remains the
platform acceptance gate (the Linux mocked API tests are not NTFS evidence).
