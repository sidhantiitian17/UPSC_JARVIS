# PYQ Dataset — official UPSC site se Markdown dataset (Hinglish)

> Status (2026-11-01, owner laptop): **fetch works** (99 English PDFs, `www.upsc.gov.in` + `/archives`). **98 of 99 PDFs are image-only, so parsing needs OCR (Tesseract not installed yet).** Only 2023 Prelims GS-I has a text layer (10/~100 questions parsed). Neeche §9 purani cloud-sandbox history hai.

## 1. Goal
UPSC ki official site ke saare **previous year question papers** download karke ek **verified, versioned, Markdown dataset** banana:
- **Prelims:** GS Paper I + CSAT (Paper II)
- **Mains:** GS I–IV, Essay
- **Optional: Sociology** Paper I & II (aapka optional)
- (Language/qualifying papers skip, jab tak aap na bolo.) **English medium** → sirf English files; Hindi files `manifest` mein `lang: hi, skipped` ke roop mein record.

## 2. Source of truth (aur kya *nahi* use karenge)
- **Official page:** `https://upsc.gov.in/examinations/previous-question-papers` (URL ek open-source scraper `realyuvishere/upsc-pyq` ke README/code se confirm hua; **site khud maine abhi nahi dekhi**).
- Us scraper se pata chala page ka structure (jab author ne likha): **saal ke hisaab se grouping → table caption mein exam ("Civil Services (Preliminary/Main) Examination") → rows mein category (Optional, Literature, Compulsory Language, General Studies, General) → har row mein PDF links.** Site badal sakti hai. Hamara fetcher ye sab *runtime par* verify karega, aur structure na mile to loudly fail karega.
- **Third-party "PYQ" repos/sites ko source nahi banayenge.** Example: `vinaykumargb/UPSC-Mains-PYQs` ka description khud kehta hai *"Generated using Claude AI"*; `Shabber10/ALL-PYQ-Papers`, `sk417/UPSC-PYQ` jaise repos ke PDFs ka origin unverified hai. **Provenance rule:** har question ka `source_url` official domain par hona chahiye.
- `realyuvishere/upsc-pyq` (MIT, 1★, ~2.9 GB size kyunki usme PDFs commit hain): **reference ke taur par padha**, clone nahi kiya. Uski limits: resume nahi, hash nahi, `robots.txt` check nahi, retry nahi, sirf 1s sleep. Hum apna fetcher likhenge.

## 3. Legal / publishing policy (zaroori)
| Cheez | Policy |
|---|---|
| **Aapka GitHub repo PUBLIC hai** (API se verify: `visibility: public`) | PYQ PDFs ya dataset md ko public repo mein commit karna = redistribution. UPSC ki content/copyright policy maine **padhi nahi** (site blocked). |
| Raw PDFs | **Kabhi commit nahi.** `datasets/pyq/raw/` hamesha `.gitignore`. |
| Generated md dataset | **Owner ne opt-in kiya (2026-11-01):** md/keys/syllabus/reports commit honge; owner sab kaam ke baad repo **private** karega. **Dhyan:** public rehte waqt jo commit hua wo git history/forks/caches mein rehta hai, private karne se purana copy gayab nahi hota. Agar ye matter karta hai to dataset commits hata kar history rewrite karni padegi. UPSC policy ab bhi padhi nahi gayi. |
| Fetcher behaviour | `robots.txt` padhe, `User-Agent` apna naam batayega, **kam rate** (≥ 2 s delay, 1 connection), resume, **koi login/captcha bypass nahi** |
| Personal use | Padhai ke liye local copy; third-party ko redistribute nahi |

## 4. Folder layout
```
datasets/pyq/
  README.md                       # kaise chalayein, status
  manifest.jsonl                  # 1 line / source PDF (git-tracked: sirf URLs+hash, content nahi)
  raw/                            # PDFs — gitignored (never committed)
  md/                             # generated dataset — committed (owner opt-in, §3)
    prelims/2024/gs-paper-1.md
    prelims/2024/csat.md
    mains/2024/gs-1.md  gs-2.md  gs-3.md  gs-4.md  essay.md
    optional/sociology/2024/paper-1.md  paper-2.md
  keys/                           # official answer keys (agar site par mile)
  reports/coverage.md             # kaun sa saal/paper mila, kaun sa missing/failed
  reports/review-sample.md        # owner ke spot-check ke liye
  schema/                         # JSON Schemas (neeche §5)
tools/pyq/                        # fetch / extract / parse / validate (Python, uv)
```

## 5. File format (Markdown + machine-readable YAML)

### 5.1 File-level front matter
```yaml
---
dataset: upsc-pyq
schema_version: 1
exam: cse                 # cse
phase: prelims            # prelims | mains
year: 2024
paper: gs-paper-1         # gs-paper-1 | csat | gs-1..4 | essay | sociology-1 | sociology-2
paper_title: "General Studies Paper I"
lang: en
source_url: "https://upsc.gov.in/…/<file>.pdf"   # exactly jaisa manifest mein
source_sha256: "<hex>"
retrieved_at: "2026-11-01T00:00:00Z"
page_count: 24
parser: "tools/pyq 0.1.0"
question_count: 100
expected_question_count: 100      # warning-level check, fail nahi
verified_count: 0                 # owner ke verify karne par badhta hai
---
```

### 5.2 Per-question block (Prelims example)
````markdown
## Q1
```yaml
id: PRE-2024-GS1-001
phase: prelims
year: 2024
paper: gs-paper-1
number: 1
page: 3
marks: 2                 # paper ke instructions page se; na mile to null
negative_marks: 0.66     # same
answer: null             # official key se; warna null
answer_source: none      # official-key | owner-verified | none
suggested_answer: null   # LLM guess ho to yahan, label unverified, GATE/score mein kabhi use nahi
status: parsed           # parsed → reviewed → verified   (| failed)
tags: []                 # syllabus nodes — baad mein (H1)
```
**Question.** With reference to …, consider the following statements:

1. …
2. …

Which of the statements given above is/are correct?

- (a) 1 only
- (b) 2 only
- (c) Both 1 and 2
- (d) Neither 1 nor 2
````

### 5.3 Mains / Sociology (multi-part)
```yaml
id: MAINS-2023-GS2-014
phase: mains
paper: gs-2
number: 14
marks: 15
word_limit: 250
parts: []                # Sociology: [{label: a, marks: 10, text: "…"}, {label: b, marks: 20, text: "…"}]
section: null            # Sociology: A | B
answer: null             # model answer nahi; PYQ sirf question hai
status: parsed
tags: []
```

### 5.4 JSON Schema (validator ke liye)
```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "UPSC PYQ question",
  "type": "object",
  "required": ["id", "phase", "year", "paper", "number", "status", "answer_source"],
  "properties": {
    "id": {"type": "string", "pattern": "^(PRE|MAINS|OPT-SOC)-[0-9]{4}-[A-Z0-9]+-[0-9]{3}$"},
    "phase": {"enum": ["prelims", "mains", "optional"]},
    "year": {"type": "integer", "minimum": 1979, "maximum": 2100},
    "paper": {"type": "string"},
    "number": {"type": "integer", "minimum": 1},
    "page": {"type": ["integer", "null"]},
    "marks": {"type": ["number", "null"]},
    "negative_marks": {"type": ["number", "null"]},
    "word_limit": {"type": ["integer", "null"]},
    "section": {"type": ["string", "null"]},
    "parts": {"type": "array", "items": {"type": "object", "required": ["label", "text"]}},
    "answer": {"type": ["string", "null"], "pattern": "^[abcd]$"},
    "answer_source": {"enum": ["official-key", "owner-verified", "none"]},
    "suggested_answer": {"type": ["string", "null"]},
    "status": {"enum": ["parsed", "reviewed", "verified", "failed"]},
    "tags": {"type": "array", "items": {"type": "string"}}
  },
  "allOf": [
    {"if": {"properties": {"phase": {"const": "prelims"}}},
     "then": {"required": ["page"]}},
    {"if": {"properties": {"answer": {"type": "string"}}, "required": ["answer"]},
     "then": {"properties": {"answer_source": {"enum": ["official-key", "owner-verified"]}}}}
  ]
}
```
(Ye draft hai. WU-P00-003 mein spec-first tests ke saath finalize hoga; real PDFs dekhne ke baad `year` ki lower bound, Sociology id prefix, etc. adjust honge.)

## 6. Pipeline (5 stages, har stage idempotent)

| Stage | Kaam | Kaise | Fail hone par |
|---|---|---|---|
| 1. **Fetch** | Listing page parse → PDF links → download | `requests/httpx`, `robots.txt`, ≥ 2 s delay, resume (ETag/Last-Modified), sha256, `manifest.jsonl` | Structure badli → loud error + saved HTML snapshot |
| 2. **Extract** | PDF → page-wise text | `pdfplumber` (MIT) / `pypdfium2` (license WU mein verify; GitHub metadata `None` dikha) | **Scanned detect** (chars/page low) → OCR path |
| 2b. OCR path | Scanned PDFs | `OCRmyPDF` (MPL-2.0, Tesseract) printed text ke liye; doosra opinion Gemini vision (cloud, `LLMClient` ke through) | `status: failed`, manual review |
| 3. **Parse** | Text → questions | Deterministic regex (question numbering, `(a)–(d)`, marks lines). LLM sirf *failed segments* repair kare, **aur parsed text source text ka substring/near-match hona zaroori** | `failed` + report |
| 4. **Validate** | Schema + counts + continuity | JSON Schema; question numbers 1..N continuous; har Prelims Q ke 4 options; duplicates nahi; expected counts (GS-I ~100, CSAT ~80; **warning**, fail nahi) | coverage report mein flag |
| 5. **Review** | Human verify | `reports/review-sample.md`: random **10%** + saare flagged items, PDF-page text vs parsed side-by-side. Owner `status: verified` set kare | verified nahi to gate/training mein "gold" nahi |

**Answer keys:** fetcher official site par key section dhoondega. Na mile to `answer: null`. **LLM se answer nikalna allowed hai sirf `suggested_answer` ke roop mein, `unverified`; gate/scoring/training gold mein kabhi nahi.** Owner ek trusted source se `owner-verified` kar sakta hai.

## 7. Quality gates (Phase 0 exit)
| Check | Target |
|---|---|
| Provenance | 100% questions ka official `source_url` + `source_sha256` |
| Parse accuracy (owner spot-check, 100 random Prelims Q) | **≥ 98/100** exact (stem + 4 options) |
| Mains/Sociology spot-check (50 random) | **≥ 47/50** |
| Count checks | har paper `question_count` vs expected → mismatch ya to explained ya fixed |
| Coverage report | har (year × paper) ke liye: fetched / parsed / verified / failed |
| Reproducibility | `tools/pyq run` do baar chalane par same hash/outputs |

## 8. Dataset ke aage ke use
| Use | Phase |
|---|---|
| PYQ Lab corpus (trend, split-view, trap stats) | P4 (ab P0 ka output consume karta hai) |
| Laya/baseline **gold evaluation set** (H1 tagging, H4 directive, H5 traps, H6 format) | P0 bake-off |
| Sociology optional: Mains Studio, question bank | P5 |
| Distractor Notes (Prelims options) | P4 |
| Next-year "hypothesis" predictor | P4 |

## 9. Blocker aur do raste

**Blocker (2026-11-01, teesri baar check kiya):** Network policy ab theek hai (owner ne environment badla; proxy `CONNECT 200` deta hai): `huggingface.co` 200, `pib.gov.in` 301, `rbi.org.in`, `isro.gov.in`, `prsindia.org`, `india.gov.in` reachable. **Par `upsc.gov.in` TLS handshake par connection reset karta hai (TLS 1.2/1.3, plain HTTP, `www` sab par) aur `ncert.nic.in` jawab nahi deta**: ye site-side hai (is cloud IP ko filter), policy nahi, aur bypass nahi karenge. Dusre Indian gov sites chal rahe hain, to ye sab-India block nahi hai. Proxy status mein ab `ws_closed_mid_exchange` entries hain (tunnel khula, upar ka server band), `connect_rejected` nahi.

| Rasta | Kaise | Tradeoff |
|---|---|---|
| ~~A. Network allow karo~~ **(ho chuka, par kaafi nahi)** | Owner ne environment ki Network access badli; PIB/RBI/ISRO/HF ab khulte hain. `upsc.gov.in` phir bhi site-side reset deta hai. | Is cloud se PYQ nahi aa sakte |
| **B. Aapke Windows laptop par (ab recommended)** | `tools/pyq` ready (35 tests, synthetic fixtures). `cd tools\pyq; uv sync; uv run pyq --out ..\..\datasets\pyq run`. Real-PDF parsing issues ek-do round mein fix honge: laptop se aaye `reports/coverage.md` + `snapshots/` mere paas aane par main parser test-first theek karunga. | Mere paas real PDFs par testing tab tak nahi |

Dono ho sakte hain. **Main A ko prefer karunga**, kyunki parser real PDFs ke bina "no vibe" ke against hai (meri assumptions test nahi hongi).

## 10. Work Units
`agents/roadmap/PHASE_0.md` mein: WU-P00-001 (fetch) … 007 (review sample), aur `specs/pyq-dataset.feature` mein Gherkin.

## Private local Prelims booklet review

From the repository checkout, prepare a **draft review only** for an existing
copy you are authorized to process locally. The selected 2016–2026 GS-I or CSAT
slot must match the exact official URL, size and SHA-256 already pinned in
`datasets/pyq/manifest.jsonl`. This command never downloads a booklet.

```text
uv run --project tools/pyq pyq review-local-booklet "/path/to/authorized-paper.pdf" --year 2024 --paper gs-paper-1 --review-dir "/path/outside/git/gs24-review" --authorized-local-copy
```

Use a new private directory with an existing parent, outside a Git checkout.
The CLI prints counts only. Open the resulting `review.json` alongside the
original PDF: `languages.en.slots` and `languages.hi.slots` contain the printed
number, page/column, draft text, or reason a slot needs attention. The `regions`
array retains extracted text even when its language or layout could not be
resolved. Check the printed ID, shared passage/figures, stem and option order
against the actual page. Empty and unresolved pages are reported separately.

For a scanned copy, add `--ocr` to use **already installed** English and
Hindi Tesseract data, or `--ocr-english` for an explicit English-only pass.
If the selected data is missing, the command stops rather than substituting
another language. In English-only mode every Hindi slot stays unprocessed.

Both OCR modes write a separate `ocr-preview.json` (schema 2) for **manual
comparison only**. Neither the Review Queue importer nor the companion export
takes this file; the native text-layer `review.json` (schema 1) is unchanged.
Compare each OCR draft with the exact local PDF before using it. A draft
requires a printed number, four nonempty choices in A–D order, and the next
consecutive printed number as a closing anchor. Source regions identify
page/column; the closing anchor is listed separately. A crop can continue
into the next column or page only without a gap and within two pages. An
unread, timed-out, unsupported-language or nonconsecutive region breaks the
draft; the last question can remain unresolved without a following anchor.
An OCR slot without an anchor is **unprocessed**, not proven missing. The
report separates failed candidates, unprocessed slots, and region-level
OCR errors. OCR uses one process at a time, a per-region timeout and a
booklet OCR budget; it does not install software or download language data.
It can misread words, especially figures and equations, and never verifies
a question.

Every language has the same fixed expected roster for that paper (GS-I 100,
CSAT 80); the two language views are not twice as many questions. A draft
has source evidence but is not owner-verified. No answer, correctness, or
improvement to the shipped corpus is claimed. Nothing is written to
`datasets/pyq/md` or the app database. Only after comparing with the official
copy should the owner use the existing in-app review process. Do not commit,
upload or share the private review output or PDFs without permission.

### Stage missing drafts in the app's existing Repair queue

Use the next command only with the native schema-1 review file from this
workflow. Do not rename or edit a schema-2 OCR preview to import it.

Use owner-controlled local folders, not cloud-synced, network-shared, or Git
folders. On Windows the privacy of the files depends on your existing folder
permissions. The tools refuse obvious UNC/device paths, but cannot detect
every mapped drive or synced folder.

To stage the private report, the same exact pinned PDF must already be in the
app's saved booklet cache. Open the app once so the profile and consent
generation exist, then close it. Register the **authorized existing local
PDF** without downloading or moving the original:

```text
uv run --project apps/sidecar python -m jarvis.pyq.local_cache --profile "/path/to/JARVIS-data" --pdf "/path/to/authorized-paper.pdf" --booklet gs24 --authorized-local-copy
```

This read-only preview prints the pinned SHA-256, bytes, cache state and
receipt. Review them and repeat with
`--accept-digest <full accept_digest>`. This copies only the same exact
original PDF to the selected profile's private cache. It refuses a different
edition, links, devices, obvious network paths, malformed or stale receipt,
or a conflicting file already at the destination. An identical saved file
is a no-op. The cache filesystem must support hard links for atomic
no-overwrite publication; never delete a conflicting file just to bypass the
guard. Choose owner-controlled directories and check their Windows ACLs. On Windows,
the drive type check refuses mapped network drives; ordinary local-looking
mounts or synced folders cannot always be identified automatically. The Windows
check is mocked in tests and still needs real platform validation. Nothing is
downloaded, no answer key is imported, and no question becomes verified.
Paper ids are `gs16` through `gs26` and `cs16` through `cs26`.

Use your existing local profile directory containing `jarvis.db`, following
your usual backup routine. The following review command also never tries to
fetch the original.

1. Preview without a write, and compare the local report with your booklet:

   ```text
   uv run --project apps/sidecar python -m jarvis.pyq.local_review --profile "/path/to/JARVIS-data" --report "/path/to/gs24-review/review.json"
   ```

2. To accept the **exact** current preview, repeat with
   `--accept-digest <full accept_digest from the preview>`. An edited report,
   different edition, changed roster, restored profile or erased companion
   queue invalidates the preview. Generate a fresh one before staging. Import is
   transactional and a replay adds no duplicates.
3. Open **PYQ → Repair queue** and compare the exact question and its four
   choices against the booklet. This handoff stages only missing English
   single-page drafts. Existing rows, failed records, cross-page drafts, and
   the Hindi view are not overwritten or staged; keep those for separate
   human review. The app's normal comparison and verification are still
   required. No imported draft receives an answer, score, or verified status.

### Inspect unresolved bilingual and multi-page candidates

The app has one English question identity and one source page per row. Do not
collapse Hindi translations or multi-page drafts into those rows. Instead,
use the validated private report to export a static review document:

```text
uv run --project apps/sidecar python -m jarvis.pyq.local_review --profile "/path/to/JARVIS-data" --report "/path/to/gs24-review/review.json" --unresolved-dir "/new/private/unresolved-dir"
```

Open the resulting `unresolved-review.html` in your browser alongside the same
saved PDF. Choose the new directory outside Git and shared or synced folders.
The document has no scripts, forms, external links or resources. It shows Hindi
and English unresolved numbers independently, with exact page/column references,
the report digest, and local extracted regions. Unlocated/failed slots are not
presented as text ready to verify. This static view does not record manual comparison decisions; the separate companion queue below can do so. The report, PDF and database remain unchanged; this is only a private view for human inspection, not a
change to the shipped corpus or an answer source.

### Record bilingual, failed, and multi-page comparisons in the app

The companion queue preserves the independent question number and language,
all source page/column regions and the pinned edition. It does not flatten a
cross-page or Hindi question into the legacy English single-page record.

1. With the app closed and the exact saved booklet available, preview the
   unresolved candidates in the same private report:

   ```text
   uv run --project apps/sidecar python -m jarvis.pyq.local_review --profile "/path/to/JARVIS-data" --report "/path/to/gs24-review/review.json" --queue-preview
   ```

2. Review the counts (eligible, preserved, conflicts), then run the same
   command with `--queue-accept-digest <full accept_digest>` instead.
   It inserts only new identities. Changed candidates and edition conflicts
   never overwrite an existing record or its manual decision.
3. Open **PYQ → Repair queue → Bilingual / multi-page review**. Filter English
   or Hindi and review state, open the saved PDF, look at every cited page,
   correct text and four choices in printed order, and confirm the manual
   comparison. For a missing/failed row, defer or choose Needs correction, or
   enter exact regions only if you independently locate it in the original.
   The owner decision is distinct from parser status; reloading after a stale
   decision is required.
4. The companion records are local-only; they do not become scored practice
   records or supply an official answer. The legacy owner-edited or verified
   PYQ is untouched. These private records and decisions are **excluded from
   study backups**. A restored study backup is not a full archive of this
   private queue: re-import the authorized source and repeat the comparison
   explicitly on the restored profile. Open the restored app once to establish
   a fresh local consent generation, then close it before a CLI preview.
   Previous receipts are revoked on queue/study-history deletion. No previous verified PYQ state is
   changed. They can be erased using the separate privacy category without
   deleting the original PDF/report or legacy questions. Keep your authorized
   source locally if you need to stage a fresh review.

Official question-paper locators:
[Current papers](https://www.upsc.gov.in/exam-documents/question-papers/) and
[Archived papers](https://www.upsc.gov.in/archived-exam-documents/question-papers/).
UPSC's [website policy](https://cms.upsc.gov.in/website-policies/) requires
permission for reproduction and appropriate attribution. A pinned link/hash
is not permission or evidence that a PDF is present. Supply an authorized
local copy for each missing paper; do not commit, distribute or upload any
booklet or extracted text without permission. Only synthetic parser and
queue proof has run for this lane; real 22-paper completeness and independent
review remain unproven.
### Owner-selected rectangle diagnostic (local preview only)

When automatic split detection abstains, the local Python helper
`pyq.local_selected_block.preview_selected_block` accepts an explicitly authorized
single rectangle from an exact pinned booklet and one exact physical-page render.
Supply the source SHA-256, page number, DPI, actual raster size and integer
pixel rectangle and `raster_sha256(image)` digest from the owner's selection;
coordinates are top-left raster pixels, not PDF points. Same-size but different
rendered pixels refuse. It returns a distinct private, in-memory
`private_owner_rectangle_v1` comparison receipt, with OCR word and line bounds
relative to the crop. Outside the selection is **unprocessed**. No automatic
gutter repair, cross-rectangle stitching, database write or verification occurs.

This is a diagnostic developer helper, not an app UI or corpus import feature.
A draft requires a complete ordered A–D and a unique consecutive closing
number inside the same rectangle and native OCR block, with valid
nonoverlapping OCR evidence.
Compare every proposed stem and choice with the entire original source page:
a structurally valid OCR proposal can still be wrong or incomplete. Do not
rename or adapt this receipt into the owner-review import format.
