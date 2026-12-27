# UPSC JARVIS — Feature Catalogue (Hinglish)

> Ye catalogue aapki list + blueprint + naye ideas ko ek jagah laata hai. Har feature ka phase aur difficulty hai, taaki aap decide kar sako kya pehle banana hai.

> **Historical snapshot — not a live status dashboard (27 December 2026):** The 112/29/21/4 counts and each `Status (1861981)` cell below document the code audit at commit `1861981` on 25 December 2026. They are **not** an assertion of the current default branch or current PR states. Later features, merges and changed ownership require a fresh code/CI audit before any per-feature status or current total can be claimed. The original 166 rows and their audit labels are retained intentionally; do not use this snapshot as a release-readiness checklist.

**Legend**
- **Origin:** `U` = aapne maanga · `B` = original blueprint mein tha · `N` = naya idea (maine add kiya)
- **Phase:** `P1`…`P10` = `agents/roadmap/PHASE_*.md`
- **Difficulty:** 🟢 aasan · 🟡 medium · 🔴 mushkil/risky
- **Kaise:** kaun si library/approach. Repo ka status `docs/02-REPO-BOM.md` mein hai.
- **Status (`1861981` code audit, 166 features):** ✅ built `112` · 🟡 partial `29` · ⏳ open PR/branch `21` · ⬜ not yet on default `4`

**North Star:** *Verified Retained Minutes*: wo focused minutes jinke baad aapne recall test (≥70%) pass kiya. Time-on-app nahi, **yaad kitna raha**, ye asli metric hai (`docs/04-UX-STRATEGY.md`).

---

## M1 · Jarvis Brain (decision system)

> "Brain" koi ek model nahi hai. Ye rules + syllabus tree + retrieval + FSRS + LLM router + student profile ka combination hai.

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M1.1 | **Brain Context Pack**: ~2k tokens ka auto-generated student profile (weak nodes, mistake types, aaj ka plan, exam date) jo har LLM call mein jaata hai. Isse baar-baar context dene ki zaroorat nahi. | SQLite queries → template | U | P2 | 🟢 | ✅ `brain/context_pack.py` |
| M1.2 | **LLMClient**: ek hi interface, backend OmniRoute/Ollama/Gemini, caching, quota ledger, fallback | FastAPI module | U | P1 | 🟡 | ✅ `llm/` + `routers/settings.py` |
| M1.3 | **Tiered routing**: pehle code (no LLM), phir local model, phir free cloud, phir vision/heavy | rules table | U | P1 | 🟡 | ✅ `llm/policy.py` + `llm/router.py` |
| M1.4 | **Direction Drift Alert**: "Aap low-yield topic mein time laga rahe ho, high-yield chhoot raha hai" | PYQ weightage × time spent | B | P4 | 🟡 | 🟡 `insights/` |
| M1.5 | **Reverse-tracking**: current affairs padha → check karo uska static base cover hua ya nahi | graph links (CA → node) | B | P6 | 🟡 | 🟡 `current_affairs/` |
| M1.6 | **Source-grounded answers**: har AI jawab ke saath page/paragraph citation | RAG over chunks | U | P2 | 🟡 | ✅ `ask/` + `brain/grounding` |
| M1.7 | **Ask-Jarvis chat**: library + syllabus se grounded Q&A | LLMClient + retrieval | U | P2 | 🟡 | ✅ `ask/` + `routers/ext/ask.py` |
| M1.8 | **Weekly Brain Review**: "Is hafte kya sahi gaya, kya nahi, agle hafte ka plan" | LLM + stats | N | P3 | 🟡 | ✅ |
| M1.9 | **Web Assist** (human-in-loop): prompt clipboard par, aap Gemini/ChatGPT/Claude web par Send dabao, **Capture** se jawab app mein | webview + DOM read | U | P8 | 🟡 | ✅ `main/web-assist.ts` |
| M1.10 | **LLM eval harness**: golden test-sets se prompts ki quality measure | pytest + fixtures | N | P1 | 🟡 | 🟡 `apps/sidecar/tests/` + `tools/brain/` |

## M2 · Syllabus Ontology & Coverage

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M2.1 | **Syllabus tree** (Prelims GS + Mains GS1–4 + Essay) micro-theme tak, YAML mein, aap edit kar sakte ho | LLM-draft + human review | U | P2 | 🟡 | ✅ `syllabus/` + `datasets/syllabus/` |
| M2.2 | **Coverage progress bars** (paper → subject → topic → micro-theme) | (read range × recall score) | U | P2 | 🟢 | ✅ `coverage/` + `routers/coverage.py` |
| M2.3 | **Coverage heatmap** (green/amber/red/grey) | React chart | U | P2 | 🟢 | ✅ |
| M2.4 | **Honest coverage**: "padha" ≠ "yaad hai". Progress sirf recall pass hone par badhe | formula | N | P2 | 🟢 | ✅ `coverage/service.py` + `gate/` |
| M2.5 | **Completion forecast**: abhi ki speed par syllabus kab khatam hoga vs exam date | linear + variance | N | P3 | 🟢 | ⏳ Branch `feat/weekly-brain-review` |
| M2.6 | **Optional subject module**: apna syllabus tree load | YAML import | U | P10 | 🟡 | ✅ `syllabus/` + `sociology_grounded.py` |
| M2.7 | **Source Budget / Hoarding alert**: ek topic par 3 se zyada sources add karoge to warning ("top rankers kam sources, zyada revision") | rule | N | P2 | 🟢 | 🟡 `syllabus/` / `library/` |
| M2.8 | **Static ↔ current-affairs links** har node par | link table | U | P6 | 🟡 | ✅ `current_affairs/` + `syllabus/` |
| M2.9 | **Revision cycles R1–R4** per node | FSRS + planner | N | P3 | 🟡 | 🟡 |

## M3 · Study Session Engine

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M3.1 | **Pomodoro 50/10** (configurable), distraction-free mode | state machine | U | P2 | 🟢 | ✅ `study/` + `routers/sessions.py` |
| M3.2 | **Recall Gate**: timer khatam → reader lock → adaptive 10–30 MCQ | LLM + validation | U | P2 | 🟡 | ✅ `gate/` + `routers/gate.py` |
| M3.3 | **Question sources**: 70% abhi padhe hisse se, 20% purane due cards (interleaving), 10% application-type | generator | N | P2 | 🟡 | ✅ `gate/` + `gate_supplements.py` |
| M3.4 | **Restudy advice** exact page + paragraph ke saath | source_chunk_id | U | P2 | 🟢 | ✅ `gate/` + reader link |
| M3.5 | **Green/Amber/Red confidence tag** har answer par | UI | B | P2 | 🟢 | ✅ `gate/` UI confidence tags |
| M3.6 | **Emergency skip** (cost: kal ke gate mein double questions) | rule | N | P2 | 🟢 | ✅ `gate/` emergency skip |
| M3.7 | **Idle detection**: system idle > N min to session pause | Electron powerMonitor | U | P2 | 🟢 | ✅ `main/` idle detection / `study/` |
| M3.8 | **Two-minute start ritual**: bahut thaka ho to sirf 2 min "shuru to karo" | UX | N | P3 | 🟢 | 🟡 `today/` start ritual |
| M3.9 | **Shutdown ritual**: raat ko 5 Q recall + kal ka plan | UX | N | P3 | 🟢 | ⏳ Open PR #25 (`shutdown`) |
| M3.10 | **Bad-day mode**: minimum viable din (1 pomodoro + 10 cards), streak bachti hai | rule | N | P3 | 🟢 | ✅ `settings/` `bad_day_goal_minutes` |
| M3.11 | **Eye/stretch breaks** (20-20-20), hydration | OpenPets plugin | N | P3 | 🟢 | ⏳ Open PR #30 (`wellbeing`) |
| M3.12 | **Subject-wise / hour-wise daily plan**, free time aap set karo | planner v1 | U | P3 | 🟡 | ✅ `planner/day_clock.py` + `service.py` |
| M3.13 | **Focus Guard** (opt-in): active window category check (study vs distraction), data local | `active-win` | U | P3 | 🟡 | ✅ `main/focus/` + `routers/focus.py` |

## M4 · PDF Reader & Tracking

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M4.1 | **Library**: PDF add (drag-drop/folder), hash dedupe | pypdfium2 | U | P2 | 🟢 | ✅ `library/` + `routers/library.py` |
| M4.2 | **Reader**: pdf.js, text layer, last-position restore, dark mode | pdf.js | U | P2 | 🟡 | ✅ `renderer/src/library/` / reader |
| M4.3 | **Start/End bookmark** → exact range (page + character offset) store | DB | U | P2 | 🟡 | ✅ `library/` bookmarks/ranges |
| M4.4 | **Study log** (date, subject, node, time, book, pages) | DB | U | P2 | 🟢 | ✅ `study/` + `routers/sessions.py` |
| M4.5 | **Auto-tag range → syllabus nodes** | LLM (cached) | U | P2 | 🟡 | ✅ `library/` auto-tag |
| M4.6 | **Highlights + margin notes** (→ Obsidian) | pdf.js | N | P2 | 🟡 | ✅ `routers/ext/reader_marks.py` |
| M4.7 | **Page-level time heat** (kis page par kitna time) | events | N | P3 | 🟢 | ✅ `privacy/ext/reader_time.py` |
| M4.8 | **"Sahi cheez padh raha hun?" check**: range ka PYQ-relevance score | PYQ links | U | P4 | 🟡 | 🟡 |
| M4.9 | **Scanned PDF OCR** | Surya (optional) | N | P7 | 🔴 | 🟡 `main/mains-ocr-pdf.ts` |
| M4.10 | **Auto-flashcards** covered range se | LLM + validation | U | P2 | 🟡 | 🟡 `review/` + `library/` |

## M5 · Retention Engine (spaced repetition)

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M5.1 | **FSRS scheduler** | py-fsrs | U | P2 | 🟢 | ✅ `review/` + `routers/review.py` |
| M5.2 | **Due queue** (daily limit, interleaved subjects) | SQL | U | P2 | 🟢 | ✅ `review/` due queue |
| M5.3 | **Wrong answer → card** automatically | rule | N | P2 | 🟢 | ✅ `gate/` → `review/` card creation |
| M5.4 | **Forgetting-risk dashboard** (kaun se nodes bhool rahe ho) | FSRS retrievability | U | P3 | 🟢 | 🟡 `insights/` + `review/` (PR #38) |
| M5.5 | **Obsidian mirror** (cards `.md` format) | file writer | U | P2 | 🟡 | ✅ `vault/` + `vault_dashboard.py` |
| M5.6 | **Weekly consolidation test** (30 mixed Qs) | generator | N | P3 | 🟡 | 🟡 `review/` |

## M6 · PYQ Lab (Prelims)

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M6.1 | **PYQ corpus** (official UPSC PDFs → parse → **human verify**) | parser + review UI | U | P4 | 🔴 | ✅ `pyq/` + `tools/pyq/` |
| M6.2 | **Tag har PYQ → syllabus node** | LLM + review | U | P4 | 🟡 | ✅ `pyq/` + `routers/pyq.py` |
| M6.3 | **Trend analysis**: topic × year weightage | SQL + chart | U | P4 | 🟢 | ✅ `routers/pyq_explore.py` |
| M6.4 | **Source mapping**: PYQ ↔ aapki books ke paragraphs | embeddings | U | P4 | 🔴 | ✅ `pyq/` + `archive_association.py` |
| M6.5 | **Split-view compare** (2–3 books side by side), relevant paragraph highlight + PYQ tag | pdf.js ×N | U | P4 | 🔴 | 🟡 |
| M6.6 | **Trap Lab**: flags (extreme words, word-substitution, contradiction pair) + **aapka hit-rate** | regex + stats | B | P4 | 🟡 | ✅ `pyq_lab.py` + `pyq/` |
| M6.7 | **Mistake Autopsy**: Conceptual / Revision / Silly / Over-elimination | form | B | P4 | 🟢 | ✅ `pyq/insights.py` (mistake types) |
| M6.8 | **9-minute drill** (2 solve + 5 analysis + 2 notes) | UI | B | P4 | 🟢 | ✅ `pyq_lab.py` |
| M6.9 | **Distractor Notes** (galat options bhi study material) | LLM | B | P4 | 🟡 | 🟡 `pyq/` |
| M6.10 | **Bouncer questions** (obscure facts, skip-instinct training) | tagged set | B | P4 | 🟡 | 🟡 `pyq/` |
| M6.11 | **3-iteration PYQ** (baseline → source mapping → trap psychology) | workflow | B | P4 | 🟢 | ✅ `pyq_lab.py` |
| M6.12 | **Calibration chart** (confidence vs accuracy) | stats | N | P4 | 🟢 | ✅ `insights/` + `pyq/` |
| M6.13 | **Attempt-strategy simulator** ("80 vs 90 attempt karun to expected score?") | simulation | N | P10 | 🟡 | 🟡 `pyq/` / `external_mocks.py` |
| M6.14 | **Statement-type trainer** ("How many of the above…") | generator | N | P4 | 🟡 | 🟡 `pyq/` |
| M6.15 | **Next-year predictor** (distractor themes + trend se *candidate* topics; "prediction" nahi, **hypothesis**) | stats + LLM | U | P4 | 🟡 | ✅ `pyq/candidate_themes.py` |

## M7 · Mains Studio

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M7.1 | **Mains PYQ bank** (paper/year/topic) | corpus | U | P5 | 🟡 | ✅ `mains/` + `routers/mains.py` |
| M7.2 | **Question generator** (studied topic + linked current affairs) | LLM | U | P5 | 🟡 | ✅ `mains/` + `routers/ext/mains_eval.py` |
| M7.3 | **Timed tests**: topic-wise aur full GS paper | timer | U | P5 | 🟡 | ✅ `mains/paper_clock.py` |
| M7.4 | **Photo upload evaluation**: copy ki photo → transcription → rubric report | Gemini vision | U | P5 | 🔴 | ⏳ Open PR #21 (`mains-photo-ocr`) |
| M7.5 | **Rubric Modifier**: rubric YAML aap badal sako (weights, penalties) | YAML + UI | U | P5 | 🟡 | ✅ `mains/` rubric YAML |
| M7.6 | **Directive coach**: Discuss / Critically examine / Comment / Analyse… ka meaning aur structure | static content | U | P5 | 🟢 | ✅ `mains/` directives |
| M7.7 | **No-mercy remarks**: intro, body, conclusion, language, facts, diagram, word limit | rubric | U | P5 | 🟡 | ✅ `routers/ext/mains_eval.py` |
| M7.8 | **Handwriting Remediation sheet** (illegible words ki practice) | OCR confidence | U | P5 | 🔴 | ⏳ Open PR #21 (`mains-photo-ocr`) |
| M7.9 | **Topper-diff**: aap apni uploaded topper copy se compare kar sakte ho (copyright: sirf personal) | split view | B | P5 | 🟡 | 🟡 `mains/` |
| M7.10 | **Value-addition bank**: quotes, SC judgments, committees, data (verified) | curated + `verified` flag | U | P3 | 🟡 | ✅ `routers/value_bank.py` |
| M7.11 | **Daily 1-answer habit** (7–11 min timer) | planner | N | P5 | 🟢 | ✅ `privacy/ext/mains_daily.py` |
| M7.12 | **Intro/Conclusion drills** (2 lines) | LLM | N | P5 | 🟢 | 🟡 `mains/` |
| M7.13 | **Diagram trainer** (flowchart/hub-spoke templates) | static | N | P5 | 🟡 | 🟡 |
| M7.14 | **Score range** (point nahi), 2-pass median | evaluator | N | P5 | 🟡 | ✅ `routers/ext/mains_eval.py` |
| M7.15 | **Essay module**: outline builder, brainstorm map, evaluator | LLM | U | P10 | 🟡 | 🟡 `mains/` |
| M7.16 | **GS4 Ethics**: case-study framework (stakeholders → dilemma → options → decision) | rubric | N | P10 | 🟡 | 🟡 `mains/` |

## M8 · Current Affairs Engine

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M8.1 | **Sources (RSS/public)**: PIB, PRS, The Hindu/Indian Express (public RSS), RBI, ISRO, DST, MoEFCC, MEA, Down To Earth, AIR/Sansad TV, Yojana/Kurukshetra, Economic Survey/Budget, NITI Aayog, Law Commission, ARC, Supreme Court judgments | RSS + extractor | U | P6 | 🟡 | ✅ `current_affairs/` + `origin.py` |
| M8.2 | **Daily digest**: dedupe → UPSC-relevance score → 3-line summary → node tag | LLM (cached) | U | P6 | 🟡 | ✅ `current_affairs/digest.py` |
| M8.3 | **35-min newspaper mode**: time-boxed, sirf relevant | UI | B | P6 | 🟢 | 🟡 `current_affairs/reading.py` |
| M8.4 | **CA → static link** + "pehle ye static padho" | graph | U | P6 | 🟡 | ✅ `current_affairs/` + `syllabus/` |
| M8.5 | **CA quiz** (daily 10 Q) | generator | N | P6 | 🟢 | ✅ `privacy/ext/ca_daily.py` |
| M8.6 | **Monthly compilation** (Obsidian) | file writer | N | P6 | 🟢 | ✅ `current_affairs/monthly.py` |
| M8.7 | **Scheme/Index/Report tracker** (index, rank, reporting body, year) | table | N | P6 | 🟡 | ✅ `current_affairs/tracker.py` |
| M8.8 | **Bill/Act tracker** (PRS) | RSS | N | P6 | 🟢 | ✅ `current_affairs/` |
| M8.9 | **Map pins** (places in news → map) | static map | N | P6 | 🟡 | ⏳ Open PR #18 (`study-atlas`) |
| M8.10 | **UPSC notifications tracker** (official site) | RSS/poll | N | P10 | 🟢 | ✅ `current_affairs/notices.py` |

## M9 · Interview Room

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M9.1 | **DAF profile** (state, district, graduation, hobbies, service/cadre prefs) | form | B | P9 | 🟢 | ✅ `interview/profile.py` |
| M9.2 | **DAF analyzer**: har line se probable questions | LLM | N | P9 | 🟡 | ✅ `interview/profile.py` |
| M9.3 | **Silent mode**: question sirf text, AI bolta nahi | UI | U | P9 | 🟢 | ✅ `interview_turn.py` + `interview-screen.tsx` |
| M9.4 | **Vision**: eye contact, posture, hand fidget, head pose | MediaPipe Tasks JS | U | P9 | 🔴 | ✅ `interview/vision.ts` + `interview-camera.ts` |
| M9.5 | **Audio**: transcript, wpm, pauses, filler words, pitch variation | faster-whisper + parselmouth | U | P9 | 🔴 | ✅ `interview/speech.py` + `interview-mic.ts` |
| M9.6 | **Content eval**: facts, balance, ethics, structure | LLM | U | P9 | 🟡 | ✅ `interview/score.py` (+ PR #33 coaching) |
| M9.7 | **Practice score + coaching report** (frame-wise timeline) | report | U | P9 | 🟡 | ✅ `interview/coaching.tsx` + `interview/review.py` |
| M9.8 | **Home-state pack**: district facts, schemes, issues | LLM + verify | B | P9 | 🟡 | ✅ `interview/home_facts.py` |
| M9.9 | **Opinion bank** (balanced pros/cons on hot topics) | CA + LLM | N | P9 | 🟡 | ✅ `interview/opinion_drafts.py` |
| M9.10 | **Panel personalities** (stern / friendly / rapid-fire): sirf question *style* | prompt | N | P9 | 🟢 | ✅ `interview/profile.py` |
| M9.11 | **Camera/lighting/dress checklist** | static | N | P9 | 🟢 | 🟡 `interview-screen.tsx` |

## M10 · Library & Ingestion

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M10.1 | **Folder chooser**: library + vault path onboarding mein | Electron dialog | U | P1 | 🟢 | 🟡 `main/local-document-inbox.ts` |
| M10.2 | **Official sources downloader** (NCERT, Economic Survey, Budget, ARC, PIB…) | scripts | B | P7 | 🟡 | ⏳ Open PR #18 (`study-atlas`) |
| M10.3 | **Telegram link** (api_id/hash + OTP, local session, encrypted) | Telethon | U | P7 | 🔴 | ⬜ Not on `1861981` (Claude lane) |
| M10.4 | **Channel picker + filetype filter + incremental sync** | Telethon | U | P7 | 🟡 | ⬜ Not on `1861981` (Claude lane) |
| M10.5 | **FloodWait-safe** (random delays, concurrency cap) | rate limiter | B | P7 | 🟡 | ⬜ Not on `1861981` (Claude lane) |
| M10.6 | **Auto-ingest** (text, chunks, index, tag) | worker | U | P7 | 🟡 | ⏳ Branch `feat/library-ingest` |
| M10.7 | **Dedupe** (sha256) | DB | N | P2 | 🟢 | ✅ `library/` sha256 dedupe |
| M10.8 | **Obsidian vault**: daily notes, session notes, MOCs, cards, backlinks | file writer | U | P2→P7 | 🟡 | ✅ `vault/` (+ `feat/vault-and-phone`) |

## M11 · Focus Browser

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M11.1 | **Embedded browser** (WebContentsView, alag session) | Electron | U | P8 | 🟡 | ✅ `main/ext/focus-browser.ts` + `browser-screen.tsx` |
| M11.2 | **YouTube Shorts ban** (URL block + CSS hide) | webRequest | U | P8 | 🟢 | ✅ `main/focus-ads.ts` + `focus-browser.ts` |
| M11.3 | **Ad-block** (Ghostery) | library | U | P8 | 🟡 | ✅ `main/focus-ads.ts` |
| M11.4 | **Allowlist** channels/playlists + relevance gate (title/description classify) | LLM | U | P8 | 🟡 | ✅ `routers/ext/lecture_gate.py` + `lecture_search.py` |
| M11.5 | **Recommendations/feed hide** | CSS inject | U | P8 | 🟢 | ✅ `main/focus-ads.ts` + `focus-browser.ts` |
| M11.6 | **AI side panel**: lecture par sawal, timestamped notes → Obsidian | transcript + LLM | U | P8 | 🔴 | ✅ `routers/ext/lecture_study.py` + `transcripts.py` |
| M11.7 | **Lecture ↔ syllabus node** link, watched time log | DB | N | P8 | 🟡 | ✅ `routers/ext/lecture_study.py` |
| M11.8 | **Break-glass**: 5 min "free browsing" with cost | rule | N | P8 | 🟢 | ✅ `main/ext/focus-browser.ts` + `focus-rules` |

## M12 · Gamification & Companion

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M12.1 | **XP/Levels** (verified minutes se, na ki sirf time se) | event log | U | P3 | 🟢 | ✅ `gamification/` + `routers/gamification.py` |
| M12.2 | **Streak + freeze + comeback quest** (no shame) | rule | N | P3 | 🟢 | ✅ `gamification/` streak/freeze |
| M12.3 | **Quests/Badges** (weekly) | rule | U | P3 | 🟢 | ⏳ Open PR #20 (`quests-journey`) |
| M12.4 | **Syllabus journey map** ("kitna aaye, kitna baaki") | UI | U | P2 | 🟡 | ⏳ Open PR #20 (`quests-journey`) |
| M12.5 | **Pet** (OpenPets): idle par tokna, gate pass par celebrate | CLI/MCP | U | P3 | 🟡 | ✅ `main/pet/pet-service.ts` + `openpets-transport.ts` |
| M12.6 | **Pet modes**: Coach / Strict / Silent | settings | N | P3 | 🟢 | ✅ `packages/shared/src/pet.ts` + `settings-screen.tsx` |
| M12.7 | **Motivation popups**: quote/jargon/fact + **author/citation** + "Mains mein kaise use karein" (sirf `verified`) | curated DB | U | P3 | 🟡 | ⏳ Open PR #31 (`quotes-m12-7-9`) |
| M12.8 | **Level-gated rewards** (pet skins) | assets (license check) | N | P3 | 🟢 | ⏳ Open PR #20 (`quests-journey`) |

## M13 · Habit Breaker

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M13.1 | **Start-delay tracking** (planned vs actual) | events | N | P3 | 🟢 | ✅ `planner/start_delay.py` |
| M13.2 | **Session quality score** (focused/elapsed, pauses) | events | N | P3 | 🟢 | ✅ `study/` session quality |
| M13.3 | **Doomscroll detector** (distraction app time, opt-in, local) | active-win | N | P3 | 🟡 | ✅ `main/focus/` + `routers/guards.py` |
| M13.4 | **Commitment contract** ("plan miss to kal catch-up gate") | rule | N | P3 | 🟢 | ✅ `planner/catch_up.py` |
| M13.5 | **Weekly honesty report** (claimed vs verified hours) | stats | N | P3 | 🟢 | ✅ `insights/` + `routers/insights.py` |
| M13.6 | **Sleep guard** (late-night session par warning) | clock | N | P3 | 🟢 | ✅ `guards/` + `settings-screen.tsx` (`SleepCard`) |
| M13.7 | **Burnout guard** (lagatar bahut lambe din → forced rest day suggestion) | rule | N | P3 | 🟢 | ✅ `guards/` |
| M13.8 | **Phone nudges** (Telegram bot): plan, quick MCQs | bot | N | P10 | 🟡 | ⏳ Open PR #32 (`telegram-nudges-m13-8`) |

## M14 · Planner

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M14.1 | **Backward planner** (exam date se) | algorithm | N | P10 | 🟡 | ✅ `planner/backward_plan.py` + `backward-planner.tsx` |
| M14.2 | **Daily hour-wise plan** | planner | U | P3 | 🟡 | ✅ `planner/day_clock.py` + `study-windows.tsx` |
| M14.3 | **Missed-day rebalance** | Read-only one-day deficit and optional bounded general recovery comparison; no multi-day rescheduling | N | P3/P10 | 🟡 | ✅ `planner/multiday.py` + `topic_recovery.py` |
| M14.4 | **Mock/test calendar** | calendar | N | P10 | 🟢 | ✅ `planner/mock_calendar.py` + `routers/mock_calendar.py` |
| M14.5 | **Last-60-days mode** (revision + tests only) | mode | N | P10 | 🟢 | ✅ `planner/last_sixty.py` (+ PR #29 IST fix) |

## M15 · Tests & Analytics

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M15.1 | **Prelims full mock** (negative marking configurable, default −1/3) | engine | U | P10 | 🟡 | ✅ `pyq/` + `external_mocks.py` |
| M15.2 | **CSAT module** (comprehension / numeracy / reasoning, time drills) | generator | N | P10 | 🟡 | ✅ `csat/` + `routers/csat.py` (+ PR #37) |
| M15.3 | **Truth Dashboard** (Verified Retained Minutes, calibration, risk) | charts | N | P3 | 🟡 | 🟡 `insights/` (+ PR #38) |
| M15.4 | **Sectional tests**, per-topic accuracy, time per Q | stats | U | P4 | 🟢 | ✅ `pyq/` + `pyq/insights.py` |
| M15.5 | **Import external mock results** (CSV) | importer | N | P10 | 🟢 | ✅ `external_mocks/` + `routers/external_mocks.py` |

## M16 · Platform

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M16.1 | **Backup/export/restore** (one zip) | script | N | P10 | 🟢 | ✅ `study_backup.py` + `study_full_copy.py` |
| M16.2 | **Secure secrets** (API keys, Telegram session) | `safeStorage` | N | P1 | 🟢 | ✅ `main/secret-store.ts` (`safeStorage`) |
| M16.3 | **Privacy panel** ("kya store ho raha hai") | UI | N | P3 | 🟢 | ✅ `privacy/` + `routers/privacy.py` |
| M16.4 | **Hindi/English UI** | i18n | N | P10 | 🟡 | 🟡 `renderer/src/i18n/` (Gemini lane) |
| M16.5 | **Quota ledger** (kis provider se kitna use hua) | DB | U | P1 | 🟢 | ⏳ Open PR #19 (`platform-status`) |
| M16.6 | **Offline mode** (local model only) | routing | U | P1 | 🟡 | ✅ `llm/` + `local-model-card.tsx` |
| M16.7 | **Updater / version pinning of sidecars** | script | N | P10 | 🟡 | ⏳ Open PR #19 (`platform-status`) |
| M16.8 | **Report bad question / wrong fact** | UI | N | P2 | 🟢 | ⏳ Open PR #19 (`platform-status`) |

---

## Jo main jaan-boojh kar *nahi* bana raha (aur kyun)

| Feature | Kyun nahi |
|---|---|
| Paywalled newspaper scraping | ToS/legal risk. RSS use hoga. |
| Telegram protected-content bypass | ToS/copyright. |
| "Predicted UPSC marks" | Koi tool ye reliably nahi bata sakta. "Practice score" hi dikhayenge. |
| Public leaderboard | Comparison anxiety. Optional baad mein. |
| Phone ko lock karna | Desktop app se possible nahi. Telegram-bot nudges alternative. |
| Auto "AI detects cheating" | Self-study app hai, honesty aapki. |

---

## Addendum (2026-11-01): owner inputs + repo brainstorm

> Naye IDs existing modules mein jode gaye hain (module number same). Detail: `docs/06`, `07`, `08`.

| ID | Feature | Kaise | Origin | Phase | Diff | Status (`1861981`) |
|---|---|---|---|---|---|---|
| M1.11 | **Decision Heads** (syllabus-node, grounded, relevance, directive, trap flags) via `DecisionClient`, bake-off se adopt | laya / fastembed+LR / SetFit | U | P0 | 🔴 | 🟡 `tools/brain/` |
| M1.12 | **Prompt regression tests** (CI) | promptfoo ya pytest golden | N | P1 | 🟡 | 🟡 `apps/sidecar/tests/` |
| M2.10 | **Sociology optional ontology** (Paper I & II, thinkers + concepts) official syllabus se | ontology YAML + owner review | U | P2 | 🟡 | ✅ `sociology_grounded.py` + `datasets/syllabus/` |
| M3.14 | **ActivityWatch-powered "aaj kahan time gaya"** weekly view | ActivityWatch sidecar | N | P3 | 🟡 | ⏳ Open PR #18 (`study-atlas`/day view) |
| M4.11 | **Scanned PDF → searchable** automatic | OCRmyPDF + Tesseract | N | P7 | 🟡 | 🟡 `main/mains-ocr-pdf.ts` (PR #21 OCR) |
| M4.12 | **Ek subject ki kai books**: ek book screen par, doosri ek click mein usi topic par; line par bookmark, doubt aur sawaal (owner ask, 2026-12-26; 166 ke alawa) | word match, AI sirf poochne par | U | P2 | 🟡 | 🟡 `reader/subject-books/` + `library/same_topic.py`, real books par test baaki (`docs/SAME-TOPIC.md`) |
| M5.7 | **Vault dashboards** (coverage/due/streak) bina UI code | Obsidian Dataview | N | P2 | 🟢 | ✅ `vault/` + `vault_dashboard.py` |
| M5.8 | **Mind-map per syllabus node** | markmap | N | P3 | 🟢 | ✅ |
| M5.9 | **Personal FSRS parameters** | fsrs-optimizer | N | P10 | 🟡 | ⏳ Open PR #17 (`decisions-fsrs`) |
| M6.16 | **Official PYQ dataset (Markdown)**: Prelims GS-I + CSAT, Mains GS I–IV + Essay, Sociology I & II, provenance + verification | `tools/pyq` | U | P0 | 🔴 | ✅ `datasets/pyq/` + `tools/pyq/` |
| M6.17 | **Official syllabus + answer-key ingest** (sirf official) | `tools/pyq` | N | P0 | 🟡 | ✅ `tools/pyq/` + `pyq/booklets.py` |
| M7.17 | **Sociology answer templates** (directive + thinkers + Indian sociologists) | rubric + LLM | N | P5 | 🟡 | ✅ `sociology_grounded.py` + `mains/` |
| M7.18 | **Diagram trainer** (flowchart/hub-spoke, timed) | excalidraw | N | P5 | 🟡 | ⬜ Not found in `1861981` |
| M7.19 | **Topper's answers**: published Mains test copies, naam, rank, saal aur paper se; question se dhoondo, apne answer ke saath rakho (sirf links) | index + split view | N | P5 | 🟢 | ✅ `toppers/` + `routers/ext/topper_answers.py` |
| M12.9 | **Verified quote bank** (public-domain texts mein exact-match + citation) | script + owner review | N | P3 | 🟡 | ⏳ Open PR #31 (`quotes-m12-7-9`) |
| M12.10 | **Wellbeing via OpenPets plugins** (Focus Buddy, Mood Check-in, Water, Anxiety Aid) | openpets | U | P3 | 🟢 | ⏳ Open PR #30 (`wellbeing-m12-10`) |
| M16.9 | **Phone revision pack** (`.apkg` export → Anki mobile) | genanki | N | P10 | 🟢 | ⏳ Branch `feat/vault-and-phone` |
| M16.10 | **Windows-first packaging + CRLF-safe hooks** | `.gitattributes`, NSIS later | N | P1/P10 | 🟡 | ✅ `apps/desktop/build/windows_stage.py` + `windows-stage.yml` |

---

## Count
- Kul features: **166** (16 modules; addendum shamil) · P0: 3 · P1–P2: 40 · P3: 34 · baaki P4–P10
- Sabko ek saath mat banao. Phase 2 ka 7-din dogfood complete hone ke baad hi aage badho.
