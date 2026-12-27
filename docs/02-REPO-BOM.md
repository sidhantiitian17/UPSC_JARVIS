# Repo Bill of Materials (BOM) — Verified

> Verification date: 2026-11-01. "Exists" = `git ls-remote` se confirm. "Inspected" = maine clone karke code/README padha. "License" = LICENSE file se.
> **Rule:** repo ko sirf teen label milenge: **LIBRARY** (dependency) · **SIDECAR** (alag app) · **REFERENCE** (sirf padho). **Koi repo fork nahi hoga.**

## A. Jo hum use karenge

| Repo | Label | Role | License | Verified | Phase | Note |
|---|---|---|---|---|---|---|
| `mozilla/pdf.js` | LIBRARY | PDF reader | Apache-2.0 | exists, license | P2 | `pdfjs-dist` npm package |
| `open-spaced-repetition/py-fsrs` | LIBRARY | FSRS scheduler | MIT | exists, license | P2 | |
| `open-spaced-repetition/ts-fsrs` | LIBRARY (optional) | UI-side preview | — | exists | P3 | License maine check nahi kiya |
| `diegosouzapw/OmniRoute` | **SIDECAR** | Free AI gateway `:20128` | MIT | **inspected**, license | P1 | `npm i -g omniroute`. Clone 862 MB, isliye fork nahi. Version pin karo. README ke "380 providers/150+ free" claims maine verify **nahi** kiye. |
| `ollama/ollama` | **SIDECAR** | Local models | — | exists | P1 | License maine check nahi kiya (public MIT jaana-pehchana hai, par verify karo) |
| `OpenPetsHQ/openpets` | **SIDECAR** | 2D pet + plugin SDK + CLI/MCP | MIT | **inspected**, license | P3 | Desktop release download hota hai. 72 MB monorepo, fork nahi. |
| `LonamiWebs/Telethon` | LIBRARY | Telegram client | MIT | exists, license | P7 | Sirf aapka user-session |
| `SYSTRAN/faster-whisper` | LIBRARY | Speech-to-text | MIT | exists, license | P9 | CPU par `small`/`base` model |
| `google-ai-edge/mediapipe` | LIBRARY | Face/Pose/Hand (Tasks, JS) | — | exists | P9 | `@mediapipe/tasks-vision`; license maine check nahi kiya |
| `ghostery/adblocker` | LIBRARY | Browser ad-block | MPL-2.0 | exists, license | P8 | npm package ka exact naam WU mein verify karo |
| `datalab-to/surya` | LIBRARY (optional) | OCR + line boxes (legibility) | Apache-2.0 (code); weights OpenRAIL-M | exists, license | P5/P7 | Weights: personal/research free; **public distribution se pehle terms padho** |
| `datalab-to/marker` | LIBRARY (optional) | Scanned/complex PDF → markdown | Apache-2.0 (code); weights OpenRAIL-M | exists, license | P7 | Default text extraction `pypdfium2` se; marker sirf zaroorat par |
| `BerriAI/litellm` | LIBRARY (Plan B) | Gateway ka fallback | MIT, par kuch `enterprise` directories par alag license (LICENSE file ke hisaab se) | exists, license | — | Agar OmniRoute fail ho |
| `HKUDS/LightRAG` | LIBRARY (deferred) | Graph RAG | MIT | exists, license | **Later** | Trigger: `docs/architecture.md` → Add Later |

## B. Sirf reference (code copy nahi)

| Repo | Kyun reference | License | Verified | Finding |
|---|---|---|---|---|
| `Sachin23991/upsc-os` | UI ideas (dashboard, planner, streaks) | **Koi nahi** | **inspected** | 48 files, Vite + React (JS), **Firebase** auth, last commit 2026-01-16 |
| `thisisAtharv/ExamEdge` | Library/leaderboard UI idea | MIT | **inspected** | MERN + Firebase + n8n; **Shastra/handwriting evaluator nahi mila** |
| `laleetborse/UPSC-Answer-Generator` | Answer-structure prompt idea | **Koi nahi** | **inspected** | 6 files, Streamlit `main.py`, answer *generator* hai, evaluator nahi |
| `amanbh2/UPSC-Star` | Mains question set ka shape | **Koi nahi** | **inspected** | Sirf Mains: GS-I 191, GS-II 185, GS-III 189, last commit 2022, answers nahi |
| `iaseth/prelimspattern` | Idea | **Koi nahi** | exists, license (content maine nahi dekha) | last commit 2022 |
| `iFurySt/open-browser-use` | Phase 8 ka experimental automation | MIT | **inspected** | Browser extension + CLI + SDKs. Electron-IAB package abhi npm par nahi |
| `QuantumNous/new-api` | Gateway alternative | **AGPL-3.0** | exists, license | Embed mat karo |
| `ahrm/sioyek` | Split-view/portal UX idea | GPL-3.0 | exists, license | Native C++, embed nahi |
| `datalab-to/chandra` | Handwriting VLM | Apache-2.0 (code); weights OpenRAIL-M | exists, license | Bhaari; commercial self-host par license chahiye |
| `cliqz-oss/adblocker` | Purana naam | — | exists | Maintained fork: ghostery/adblocker |

## C. Jo verify hue par abhi use nahi karenge

| Repo | Verified | Kyun nahi |
|---|---|---|
| `songquanpeng/one-api` | exists | OmniRoute kaafi hai |
| `HKUDS/VideoRAG` | exists | Phase 8 ke baad dekhenge |
| `abhinavsricharan/local-rag-bot`, `projectvishwagyan-source/LLM-RAG`, `Mankarjasika2506/civil-guru-ai` | exists | Content inspect nahi kiya. Hamara RAG simple hai |
| `Dineshkarthik/telegram_media_downloader`, `randaft20-cloud/Telegram-media-downloader`, `yousofss/telegram-media-downloader` | exist | Telethon se seedha likhna simple hai. Incremental-sync *idea* reference ho sakta hai |
| `Neet-Nestor/Telegram-Media-Downloader` | exists | Browser userscript, restricted-content ke liye. **Policy: use nahi** |
| `Playa-Cyrene/Cyrene-Agent`, `LorisYounger/VPet` | exist | OpenPets kaafi hai |
| `obligator11/InterviewAnalyzer`, `mrgulrez/haven-ml` | exist | Content inspect nahi kiya. Legacy `mp.solutions` hoga; hum Tasks API use karenge |
| `rinavolu/Youtube-Application` | exists | Content inspect nahi kiya |
| `ananyaem/UPSC-LLM`, `nit-in/pib`, `nit-in/download_ncert_books`, `ojhankit/dailynews-automation`, `imsoumya18/upsc_bot` | exist | Content inspect nahi kiya. Phase 6/7 mein reference ke liye dekh sakte hain |
| `ai-learning-tools/obsidian-spaced-repetition-ai`, `open-spaced-repetition/obsidian-spaced-repetition-recall` | exist | Obsidian plugins app se drive nahi hote |
| `crafter-station/webctl` | exists | RSS kaafi hai; Rust CLI premature |
| `V1rtual-Desk-Pet/V1rtual-Desk-Pet` | **MISSING (owner guess galat tha)** | Blueprint mein owner nahi diya tha |

## D. Naye dependencies jo blueprint mein nahi the (WU mein verify honge)

| Dependency | Role | Note |
|---|---|---|
| `pypdfium2` | PDF text extraction (permissive license) | Verify at WU-P02-004 |
| `sqlite-vec` | SQLite mein vector search | Verify at WU-P01-004 |
| `trafilatura` ya equivalent | Article text extraction (RSS ke baad) | Verify at P6 |
| `electron-vite`, `shadcn/ui`, `Tailwind` | UI toolchain | Verify at WU-P01-002 |
| `parselmouth` / `librosa` | Audio prosody | Verify at P9 |
| `active-win` 9.0.0 | Foreground window for Focus Guard (pinned; install script fetches a prebuilt N-API binary, allowed in `pnpm-workspace.yaml`) | MIT (`npm view`); worked on the owner laptop (spike); `npm audit` notes a moderate `minimatch` advisory in its install-time dependency tree |

> **Note:** "Verify" ka matlab: us WU ke andar agent ko pehle `npm view`/`pip index` + LICENSE check karna hai. Bina check ke dependency add nahi hogi.

## E. Owner inputs ke baad jode gaye (2026-11-01; detail `docs/08-REPO-BRAINSTORM.md`)

| Repo | Label | Role | License (GitHub API) | Verified | Phase | Note |
|---|---|---|---|---|---|---|
| `NandhaKishorM/laya` | LIBRARY (evaluate) | Decision Brain heads | Apache-2.0 (code) **and weights** (HF model-card metadata, verified 2026-11-01) | **inspected** (README, BENCHMARKS, docs), PyPI 0.4.20, ★34,782; **installed + run on sandbox CPU** (`agents/research/laya-spike.md`) | P0 | Bake-off decides per head (`docs/06`) |
| `OpenPetsHQ/openpets` | SIDECAR | Pet (**confirmed**) | MIT | **inspected** (README, cli/mcp/ipc/plugins docs) | P3 | Windows signed installer; `@open-pets/client` named-pipe IPC |
| `ActivityWatch/activitywatch` | SIDECAR (rejected for now) | Focus Guard data | MPL-2.0 | Tauri 0.14.1 Windows build installed and run on owner laptop 2026-11-02 (SHA-256 matches release digest; installer NotSigned): server never starts (`database is locked`, reproduced on a fresh DB, cause unknown). Classic build not tried | P3 | Replaced by `active-win` in ADR-015; still installed, autostart entry removed |
| `OpenPetsHQ/openpets` v4.1.0 (Windows installer) | SIDECAR | Pet app | MIT (repo); Hoodie Cat sprite licence **not verified** | installed + IPC-tested on owner laptop 2026-11-02; SHA-256 equals release digest; Authenticode Valid (SignPath Foundation) | P3 | `agents/research/pet-focusguard-spike.md` |
| `@open-pets/client` 4.1.0 | LIBRARY | Named-pipe IPC client for the pet | MIT (`npm view`) | installed with `--ignore-scripts` in a scratch folder, 0 vulnerabilities; `hello/status/react/say` run against the app | P3 | Pin exactly; wrap in `PetClient` |
| `active-win` 9.0.0 | LIBRARY | Foreground window title/app/path for Focus Guard | MIT (`npm view`) | run on owner laptop 2026-11-02 (2 ms/call after first); install script downloads a prebuilt binary from the project's GitHub release; `npm audit`: moderate `minimatch` DoS (GHSA-g3hv-75wg-m249) in install-time deps | P3 | Not added to the repo yet; add in WU-P03-005 |
| `qdrant/fastembed` | LIBRARY | CPU embeddings, bake-off baseline | Apache-2.0 | metadata | P0/P2 | |
| `huggingface/setfit` | LIBRARY (bake-off) | Few-shot tagging | Apache-2.0 | metadata | P0 | |
| `jsvine/pdfplumber` | LIBRARY | PDF text/layout | MIT | metadata | P0/P2 | |
| `tesseract-ocr/tesseract` (UB-Mannheim Windows build 5.4.0.20240606) | tool (CLI, external) | Scanned PDF page images → text (called via `subprocess`, no Python wrapper) | Apache-2.0 (winget metadata; installer SHA256 verified by winget) | installed + run on owner laptop 2026-11-01 | P0/P7 | OCRmyPDF dropped for now: it also needs Ghostscript (AGPL) which was not approved. Only the `eng` and `osd` traineddata are installed |
| `python-pillow/Pillow` 13.0.0 | LIBRARY | Page image crop/resize/border before OCR, gutter detection | MIT-CMU (HPND-style, from package metadata) | installed + used 2026-11-01; was already a transitive dependency of pdfplumber, now declared in tools/pyq/pyproject.toml | P0 | |
| `ocrmypdf/OCRmyPDF` | LIBRARY (not used) | — | MPL-2.0 | — | — | Not adopted; revisit only if Ghostscript is approved |
| `adbar/trafilatura` | LIBRARY | Article extraction | Apache-2.0 | metadata | P6 | |
| `open-spaced-repetition/fsrs-optimizer` | LIBRARY | Personal FSRS params | BSD-3-Clause | metadata | P10 | |
| `kerrickstaley/genanki` | LIBRARY | Anki `.apkg` export | MIT | metadata | P10 | |
| `markmap/markmap`, `excalidraw/excalidraw` | LIBRARY | Mind-maps, diagram trainer | MIT | metadata | P3/P5 | |
| `blacksmithgu/obsidian-dataview`, `st3v3nmw/obsidian-spaced-repetition` | Obsidian plugins (user-installed) | Vault dashboards / card review | MIT | metadata | P2 | Dataview last push Nov-2025 |
| `realyuvishere/upsc-pyq` | REFERENCE | Official-page scraper structure | MIT | **inspected** (`main.py`, README) | P0 | ~2.9 GB (PDFs committed): do not clone |
| `promptfoo/promptfoo`, `docling-project/docling`, `microsoft/markitdown`, `m-bain/whisperX`, `ggml-org/whisper.cpp`, `librosa/librosa`, `YannickJadoul/Parselmouth` (GPL-3.0), `datameet/maps` (2022), `rhasspy/piper`, `huggingface/transformers.js`, `unslothai/unsloth` | EVALUATE | See brainstorm §2 | various | metadata | later | Parselmouth GPL: avoid while repo is public |

> `pypdfium2`: GitHub licence metadata `None` → read the LICENSE file before use (WU-P00-002).

## F. Build dependencies added in Phase 1 (licences read from the npm registry, 2026-11-01)

| Package | Licence | Role | WU |
|---|---|---|---|
| `electron-vite` template (`@quick-start/create-electron`), `electron`, `vite`, `react` | MIT (template and tools) | Desktop shell scaffold (existing repo reused, not written from scratch) | P01-001 |
| `react-router-dom`, `clsx`, `tailwind-merge`, `tailwindcss`, `@tailwindcss/vite` | MIT | Routing, class utilities, styling | P01-002 |
| `class-variance-authority` | Apache-2.0 | Button variants | P01-002 |
| `lucide-react` | ISC | Icons | P01-002 |
| `@fontsource-variable/inter`, `@fontsource/noto-sans-devanagari`, `@fontsource-variable/source-serif-4` | OFL-1.1 (font licence) | Bundled fonts (offline, CSP-safe) | P01-002 |
| `vitest`, `jsdom`, `@testing-library/{react,jest-dom,user-event}` | MIT | Tests | P01-002 |
| `playwright-core` | Apache-2.0 | `pnpm e2e` Electron launch check | P01-002 |

`@electron-toolkit/preload` was removed: the preload is now a minimal sandbox-safe bridge.

## G. Sidecar and API tooling (licences read from PyPI/npm, 2026-11-01)

| Package | Licence | Role | WU |
|---|---|---|---|
| `fastapi`, `pydantic`, `pyyaml`, `jsonschema`, `hatchling`, `pytest`, `ruff` | MIT | Sidecar framework, validation, build, tests, lint | P01-001/003 |
| `uvicorn`, `httpx` | BSD-3-Clause | ASGI server, HTTP client | P01-001/003 |
| `truststore` | MIT | Native certificate verification for NCERT downloads | P07-464 |
| `openapi-typescript` | MIT | Generates `packages/shared/src/api.d.ts` from the sidecar's OpenAPI | P01-003 |
| `sqlite-vec` 0.1.9 | MIT OR Apache-2.0 (PyPI metadata) | Vector search inside SQLite (loaded in `connect()`; KNN verified in tests) | P01-004 |

## H. CI Actions (licences read from each repo's LICENSE, 2026-11-01; pinned by commit SHA in `.github/workflows/ci.yml`)

| Action | Licence | Role | WU |
|---|---|---|---|
| `actions/checkout` v7.0.1, `actions/setup-node` v7.1.0, `actions/setup-python` v7.1.0 | MIT | Checkout, Node, Python toolchains | P01-007 |
| `pnpm/action-setup` v6.1.0, `astral-sh/setup-uv` v10.3.3 | MIT | pnpm (version from `packageManager`), uv | P01-007 |

PyYAML (MIT, already listed in G) is also used by the syllabus ontology loader (P02-001). No new packages.

## I. Library (licence read from PyPI metadata, 2026-11-01)

| Package | Licence | Role | WU |
|---|---|---|---|
| `pypdfium2` 5.14.0 | BSD-3-Clause OR Apache-2.0 (bundles PDFium, BSD-3-Clause) | PDF page text extraction in the sidecar | P02-004 |
| `pdfjs-dist` 6.5.438 | Apache-2.0 (npm `license` field; mozilla/pdf.js LICENSE is Apache-2.0) | PDF page rendering + text layer in the renderer (P02-005). P04-019/P02-fix also bundle its `wasm/jbig2_nowasm_fallback.js` (PDFium CCITT/JBIG2, BSD-3-Clause) and `wasm/openjpeg_nowasm_fallback.js` (OpenJPEG JPEG 2000, BSD-2-Clause) for scanned pages; see the package's `wasm/LICENSE_*` files | P02-005 |
| `fsrs` (py-fsrs) 6.3.2 | MIT (PyPI classifier + LICENSE text) | FSRS spaced-repetition scheduling in the sidecar | P02-010 |


## F. Current affairs sources and reuse (2026-12-23)

| Source | Label | Verified scope | Decision |
|---|---|---|---|
| [CPython ElementTree](https://docs.python.org/3.12/library/xml.etree.elementtree.html) | Existing standard library | Python Software Foundation [license](https://docs.python.org/3/license.html); XML parsing without I/O | Reuse the existing runtime; UTF-8, bounded import, DTD disallowed |
| [Feedparser](https://github.com/kurtmckee/feedparser) | REFERENCE | Upstream [BSD-2-Clause license](https://github.com/kurtmckee/feedparser/blob/main/LICENSE) verified | Not installed or copied; broader feed coverage is unnecessary for this bounded slice |
| [PIB press releases](https://www.pib.gov.in/ViewRss.aspx?lang=1&reg=1) | PUBLISHER | [Reuse conditions](https://www.pib.gov.in/content/3604_2_CopyrightPolicy.aspx?lang=2&reg=6) require accurate attribution and exclude third-party content; robots permission not verified | Publisher metadata and user-supplied snapshots only, no automated fetch or archived content |

## J. Dependencies added 2026-12-24 (licences read from PyPI and npm metadata)

| Package | Licence | Role | Note |
|---|---|---|---|
| `genanki` 0.13.1 | MIT | Anki `.apkg` export | Pulls `frozendict` (**LGPL-3.0-only**, used unmodified as a separate library), `chevron` (MIT), `cached-property` (BSD) |
| `telethon` 1.46.0 | MIT | Telegram library (extra `telegram`) | Pulls `pyaes` (MIT), `rsa` (Apache-2.0), `pyasn1` (BSD-2-Clause) |
| `faster-whisper` 1.2.1 | MIT | Speech to text (extra `audio`) | Pulls `ctranslate2`, `onnxruntime` (MIT), `tokenizers`, `huggingface-hub` (Apache-2.0), `av` (BSD-3-Clause; its wheels bundle FFmpeg libraries with their own LGPL/GPL terms, check before redistributing), `numpy` (BSD), `tqdm` (MPL-2.0 AND MIT). Model weights are downloaded separately and carry their own terms |
| `numpy` >=1.26 | BSD-3-Clause | Interview signal analysis (audio extra + tests) | Already in faster-whisper; retain bundled library notices for redistribution |
| `pyinstaller` 6.22.3 | GPL-2.0-or-later with the bootloader exception | Build tool only (group `package`) | The exception allows bundling the built app under other terms |
| `@ghostery/adblocker` 2.20.3 | MPL-2.0 | Focus Browser network matching only | npm view + package LICENSE; upstream filter lists have separate licences |
| `@ghostery/adblocker-electron` 2.20.3 | MPL-2.0 | Ad blocking in the focus browser | Pulls `@ghostery/*` (MPL-2.0), `tldts-experimental` (MIT). Filter lists have their own licences |
| `@mediapipe/tasks-vision` 1.5.0 | Apache-2.0 | On-device camera cues | Model files are downloaded separately; check each model card |
| `three` 0.188.0 (`@types/three` for development) | MIT | The 3D panel room | npm package LICENSE; no dependency of its own. Loaded only when the room opens |
| Panel pictures in `interview/room/lifelike` | Made for this app | Five invented people and their room | Made with FLUX.2 [klein] 4B (Apache-2.0 weights and model card, read 2026-12-26). MediaPipe Face Landmarker and MODNet (both Apache-2.0) measured them. The clips of small acts were made with FastWan2.2-TI2V-5B (Apache-2.0) from the same picture. None of these ships. See the README there |

Optional extras: `uv sync --extra audio --extra telegram`. A plain `uv sync` installs neither.

### Offline state outline fallback

[India state boundaries, Admin2](https://github.com/datameet/maps/tree/b3fbbde595310b397a55d718e0958ce249a4fa1f/States)
by [DataMeet India community](https://datameet.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Input SHP SHA-256: `b61ebc11a7487ce1c340d55fc9d0c1a2b63af1f73191fef691c11693c726130d`.
Adapted to local SVG paths in india-outlines.json: WGS84 longitude/latitude
from 66°E, 39°N at 10 units per degree, rounded to 0.1 units and simplified
with Douglas–Peucker (0.42 units); small rings omitted. Not a verified
official border, suitable for approximate study context only.

### Topper's answers index

[Topper's Copy by Hashin](https://topperscopy.hashin.me) and the community sources it draws on, including upsckata.com:
the compilation of topper names, ranks, years, papers, institutes and links, snapshot 2026-12-22,
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Input `copies.csv` SHA-256:
`e61126fe101cb4ec9f055265157597d4a60d7c1b135591ba9b52f6df34b98a70`. That file is packaged
unchanged, and of `toppers.csv` only the name, rank and year. The app tidies names, corrects years against UPSC's lists
and adds link states from the index's own check of 2026-12-25 when it shows them. The PDFs belong to the institutes and
toppers. They are linked, never bundled, downloaded or rehosted. Ranks come from UPSC's published lists, 2017 to 2025
(upsc.gov.in, static.pib.gov.in): only the name and rank of people the index names. No marks, roll numbers, categories
or disability details. Rebuilt offline by `tools/toppers/build_data.py`; no new dependency.
