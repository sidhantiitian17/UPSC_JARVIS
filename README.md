# UPSC JARVIS

Local-first, gamified study OS for UPSC CSE 2028 (English medium, Sociology optional): PDF study → bookmark → focus timer → recall → spaced repetition. PYQ practice, Mains writing and an offline current-affairs digest now share the same local study foundation.

> **Candidate status (2026-12-24, app snapshot `3e918c9`): ready for review, not released or owner-accepted.** Exact combined snapshot `29606ad` passed Linux **8/8** verification steps: 759 sidecar + 84 PYQ + 6 brain tests, 458 desktop + 1 shared tests. The same production app source, with test-only extension `706b015`, built and passed 99 headless Linux Electron functional checks with the existing no-sandbox harness (not a security or Windows proof; native chooser tests use synthetic dialog adapters). Windows owner-device testing, real model quality and human educational accuracy/efficacy have not been accepted. No standalone Windows installer.

## What can be tried now

| Area | Implemented candidate slice | Still pending |
|---|---|---|
| Study and revision | PDF identity, reader bookmarks, timer, resumable recall, mechanically reconstructed and content-bound cloze scoring, prior-history labels, FSRS handoff, weekly revision ledger, local coverage/insights, Sociology tree, optional two-minute local warm-up and source-eligible FSRS card-state risk estimates, read-only evening review preview with fresh eligibility check, one-day recovery comparison and isolated active gate/review, reader and timer shortcuts and exact indexed-paragraph private notes | Human study-loop validation and hostile database authenticity are not established |
| PYQ Lab | Provenance-aware import/review, accepted tags, sampled weightage/drift, lexical passage suggestions, resumable two-minute practice, nine-minute drill, exact-source excerpt comparison, receipt analytics, mistake autopsy, wording cues, owner-curated Bouncers, local sectional mini-mocks, revision-bound FSRS and optional confidence calibration and exact hypothetical/assumed-accuracy strategy comparison, original premise-bound statement-count trainer and scored-receipt exact-edition source handoff and explicit per-question three distinct pass plan | Owner-confirmed official corpus/keys and semantic mapping accuracy |
| Mains | Saved private topic bank, server-timed answer draft, versioned rubric and self-review, private Sociology/Essay/Ethics outlines and timed handoff/sets, exact local citations, explicit opt-in loopback revision hints and original offline directive coach, transient introduction/conclusion drills and editable diagram templates | Official Mains bank, actual model feedback quality, range grading and handwriting OCR |
| Current affairs | Manual local RSS/Atom snapshots, owner-confirmed links to syllabus/PDF, timed reading/review, private tracker, IST monthly digest, exact linked-PDF practice and deduplicated static evidence per confirmed node and explicit linked-PDF quote proof | Live sourcing, article relevance and summary accuracy |
| Privacy and data | Local-only study-model transport, secure OS-backed key storage, guarded deletion and private one-ZIP desktop export and guarded desktop/CLI restore to a new DB | Windows native dialog acceptance, clean-machine restore exercise and full portable-profile packaging |
| Future modules | See the roadmap; browser/interview are not completed products | Focus browser, interview, full official-corpus simulations and further roadmap work; bounded original synthetic CSAT and local horizon preview exist |

**NotebookLM:** Settings offers a [manual browser handoff](docs/notebooklm-handoff.md) for documents you have rights to upload to Google. This handoff does not upload files or transfer Telegram content.

The [166-feature evidence inventory](docs/REUSE-AND-EVIDENCE.md) at `3e918c9` identifies **62 bounded implemented/test-source features, 53 partial, 51 not evidenced**. This is not a weighted completion percentage, independent test receipt, or owner acceptance. Practice verdicts are not official UPSC marks.

## Kahan se padhein (Hinglish)
| Document | Kya hai |
|---|---|
| [`docs/00-EVALUATION.md`](docs/00-EVALUATION.md) | Blueprint ka evaluation: kya sahi, kya galat, kya badla |
| [`docs/architecture.md`](docs/architecture.md) | Final architecture (simple stack, ADRs, "Don't use now") |
| [`docs/01-FEATURES.md`](docs/01-FEATURES.md) | 166 features, 16 modules, phase + difficulty |
| [`docs/02-REPO-BOM.md`](docs/02-REPO-BOM.md) | Har GitHub repo: verified, license, use/sidecar/reference |
| [`docs/REUSE-AND-EVIDENCE.md`](docs/REUSE-AND-EVIDENCE.md) | 166-feature vision vs snapshot evidence, reuse credits, content permissions aur next priorities |
| [`docs/11-WINDOWS-OWNER-TEST.md`](docs/11-WINDOWS-OWNER-TEST.md) | Windows source setup, installer blockers aur real-device acceptance runbook |
| [`docs/03-FREE-AI-STRATEGY.md`](docs/03-FREE-AI-STRATEGY.md) | Free quota + context bachane ka tareeka |
| [`docs/04-UX-STRATEGY.md`](docs/04-UX-STRATEGY.md) | JTBD, North Star, ethics, screen map |
| [`docs/05-VIBE-CODING-PLAYBOOK.md`](docs/05-VIBE-CODING-PLAYBOOK.md) | Bina coding ke build kaise karein (prompts, Windows notes) |
| [`docs/06-BRAIN-DECISION-MODEL.md`](docs/06-BRAIN-DECISION-MODEL.md) | **laya** ("jev") research, bake-off, fine-tune plan |
| [`docs/07-PYQ-DATASET.md`](docs/07-PYQ-DATASET.md) | Official PYQ → Markdown dataset (Sociology dahil): spec + blocker |
| [`docs/08-REPO-BRAINSTORM.md`](docs/08-REPO-BRAINSTORM.md) | Preparation enhance karne wale repos (verified) |
| [`specs/`](specs/) | Gherkin specs (core loop) |
| [`agents/roadmap/ALL.md`](agents/roadmap/ALL.md) | 10-phase Work Unit Roadmap |
| [`docs/source/`](docs/source/) | Original blueprint (as received) |

## Reuse and credits

UPSC CSE 2028 preparation: existing local-first code, with py-fsrs, PDF.js, pypdfium2, SQLite/FTS5, sqlite-vec, PyYAML, HTTPX, React and Electron. Their own licenses/third-party notices apply. [Credits and evidence inventory](docs/REUSE-AND-EVIDENCE.md) records versions and scope. The 166-feature catalogue is a vision, not a completed feature count; Windows acceptance, model quality and educational accuracy are separately verified. Code licensing does not establish rights to redistribute educational content.

## Pehla kadam: Windows owner test (source only)

Read the [Windows owner runbook](docs/11-WINDOWS-OWNER-TEST.md). Use a normal user account, the approved exact integration revision, Node 22+, **pnpm 10.28.0** (package-manager pin), [uv](https://docs.astral.sh/uv/), Python 3.12 and Git. Check existing tools before approving any missing dependency downloads. A public clone may not contain the latest local integration commit; verify the transferred revision and use an isolated test profile. Do not overwrite an existing study database.

From the approved source checkout (initial dependency downloads must be approved):

```powershell
git rev-parse HEAD
pnpm --version
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw "Dependency installation failed" }
Push-Location apps/sidecar
uv sync --locked --python 3.12
$uvCode = $LASTEXITCODE
Pop-Location
if ($uvCode -ne 0) { throw "Sidecar synchronization failed" }
$env:UV_OFFLINE = "1"
$env:UV_NO_SYNC = "1"
# First owner trial uses an explicit fresh profile rather than the default data directory.
$testProfile = Join-Path $env:LOCALAPPDATA ("UPSC-JARVIS-Owner-Test-" + [Guid]::NewGuid().ToString("N"))
pnpm --filter desktop build
if ($LASTEXITCODE -ne 0) { throw "Desktop build failed" }
pnpm --filter desktop exec electron . "--user-data-dir=$testProfile"
```

Pehli baar app khulne par:
1. **Settings** mein test Library folder aur Vault folder chuno. Real credentials ya model download zaroori nahi.
2. **Study** mein authorized test PDF add karo, paragraph par Start here, phir End here. Offline source-text cloze recall ka candidate flow model ke bina try karo.
3. PYQ practice, Mains manual timed answer, offline Current Affairs snapshot aur Review ki persistence verify karo. Actual scores aur skip/blockers record karo.
4. Optional [Settings → Local model](docs/14-LOCAL-MODEL-SETUP.md) mein installed endpoint/tag save karo, synthetic ping test karo, phir separately trust karke study use enable karo. Benchmark ke bina model quality claim nahi. Study inputs ke liye live cloud key ki zaroorat nahi; provider aliases/model terms aur quality ko verified mat samjho.

This is **not a packaged `.exe`**. The installer still requires bundled sidecar/runtime/config resources, native dependencies, product identity, notices and Windows verification. The uv flags prevent uv fetching/syncing at launch, not all app network activity.

## Developer verification
```bash
pnpm install --frozen-lockfile
(cd apps/sidecar && uv sync --locked --python 3.12)
pnpm dev
pnpm verify
pnpm --filter desktop build
pnpm --filter desktop e2e
```
Synchronize the separately locked PYQ/brain tool environments before full verification if needed, after approving downloads. See [the runbook](docs/11-WINDOWS-OWNER-TEST.md). Rules for agents: [CLAUDE.md](CLAUDE.md). Roadmap: [ALL.md](agents/roadmap/ALL.md).

## Current Affairs: offline headline digest

Open **Current Affairs** in the desktop sidebar. Choose the source, save its public
RSS/Atom feed as a UTF-8 XML snapshot in your browser, then **Import local snapshot**.
JARVIS stores deduplicated titles, links and publication dates locally. Filter by
Indian calendar date, or open the publisher link to verify a headline. Import
never contacts the network; snapshots are unverified and not live news.

The source registry credits the [Press Information Bureau feed catalogue](https://www.pib.gov.in/ViewRss.aspx?lang=1&reg=1)
and [PIB copyright policy](https://www.pib.gov.in/content/3604_2_CopyrightPolicy.aspx?lang=2&reg=6).
The feature reuses the existing FastAPI/SQLite sidecar and Python’s
[ElementTree](https://docs.python.org/3.12/library/xml.etree.elementtree.html), with no new
third-party dependencies and no copied source code or editorial archive.
See [offline import details and limitations](docs/10-CURRENT-AFFAIRS.md).

## Private local study backup

Local-model and Focus Guard device consent and coach/speech router destinations and revisions are not transferred in backup or restore. Older archives containing excluded authority are refused; export a fresh filtered archive from the original profile.

Private one-ZIP export and restore to a distinct new database in desktop Settings (source-level tested), plus the backup/restore CLI, preserve study sessions, practice and revision state without replacing your active profile. The ZIP contains private study data and must not be shared. [Linux-verified commands and limitations](docs/STUDY_BACKUP.md).

## Licence
Abhi tay nahi. Public karne se pehle dependencies ke licenses (aur model weights ke terms) `docs/02-REPO-BOM.md` mein dobara check karo.

## PYQ review and answer provenance

Imported questions remain **parsed** until reviewed in the app. A declared answer in a Markdown
file does not authenticate the official answer key or bind it to an edition and its option order.
Imported answer letters remain unscored suggestions; manually chosen owner answers are identified
separately. Editing a question or reordering choices clears its previous answer unless the owner
chooses a new one. If an import presents a different source edition for the same reviewed question,
the existing record is preserved and the importer reports the conflict. The official PDF URL and
recorded digest are checked for format, not independently verified from the network.

For a verified question, save two or three library passages and compare their indexed excerpts
side by side. Each citation names its exact local book and page; **Open** uses the existing Reader.
Comparison and Reader refuse a moved or changed PDF rather than presenting it as the saved edition.
These are excerpts, not several live PDF canvases or annotations drawn over the PDF.

In **PYQ Lab → Review → Practise**, a local readable Prelims GS-I question has a two-minute
practice attempt. A verified question with an explicit owner answer can receive a practice verdict,
not an official score. Unknown, stale or timed-out attempts remain unscored. After a wrong answer,
choose a mistake type and send it to Review; repeated attempts on the same revision reuse its card.
Choosing Practise again resumes an unfinished attempt with its original deadline, even after restart.
Finish the expired or outdated attempt before starting another one for that question.
Changing the question or key retires the old card. Practice attempts are local study history and
can be deleted separately from review cards in Privacy. This is not an independently verified key corpus.

**Practice lab & original papers** opens the 22 official Prelims booklets (2016-2026, Hindi and
English) beside a timed answer sheet. A paper is fetched from upsc.gov.in only when you press
**Download**, must match its pinned SHA-256, and then opens offline. Only the 2025 GS I and CSAT
booklets are scored, from the UPSC final keys for Series A; every other booklet and your own PDFs
stay unscored. The 39 worked solutions are unofficial. The lab also filters, searches and times the
imported questions, where only answers you verified can score. Its answers, notes, bookmarks and
attempts are part of **Privacy → Study history** and of private backups.

The **9-minute drill** is for one question: up to 2 minutes to solve, 5 to analyse the answer and
wording cues, and 2 for an optional private note. Early completion moves forward; reopening does
not extend any deadline. Saved notes stay on this device and are removed with **Privacy → Study
history**. The drill uses the same practice verdict and explicit Review handoff, not a mock exam
score or a batch drill.

**Trap Lab** shows English wording cues after an attempt is finished: extreme modifiers, nearly
identical choices with one word changed, and matching choices with a negation. These cues are not
answer advice. Hit rates use only timely owner-confirmed attempts whose question and key still match;
repeat attempts count as attempts, with a distinct-question count shown beside the rate. An empty
sample has no rate. No results or question text leave the device for this feature.

**External mock results** keeps owner-supplied CSV practice scores in a separate, local Insights ledger. Preview before saving, reimport without duplicates, and clear only this ledger in Settings → Privacy. [CSV format and retention](docs/19-EXTERNAL-MOCK-RESULTS.md).

**Practice Insights** separates current eligible scores from earlier revisions, unscored attempts,
timeouts, skips, changed prompts and invalid receipts. It shows median time and your explicit mistake
classifications for current eligible attempts, overall or by today’s accepted syllabus topic. An
attempt can contribute to several topic groups, but counts only once overall. It does not report
official scores, raw question text, or private drill notes.

You can optionally choose **25%, 50%, 75%, 90%, or 100%** confidence before revealing the answer.
Practice Insights displays self-reported confidence and Brier error for the first eligible receipt
of each current revision, with repeated attempts reported separately. Missing estimates stay missing.
These are descriptive local samples, not a prediction of exam performance; no existing confidence
labels are converted into probabilities.

Use **Save as Bouncer** on a verified Prelims GS-I prompt to make a manual skip-practice list.
The label never estimates difficulty or changes scoring. If the prompt or key changes, verify and
save the new revision explicitly before resuming from that list. Labels can be removed individually
or via **Privacy → Study history** without deleting the original questions or accepted topic tags.

After answering a PYQ-derived Review card, **Open original PYQ** returns to its matching recorded
question and paper citation. It does not start a timer, submit a rating, or authenticate the paper.
Cards whose prompt, edition or owner answer no longer match are excluded from both the due queue and
rating; an older source link refuses to open a silently replaced version.

**Sectional mini-mock** opens a 5-, 10-, or 20-question local set for a topic with enough accepted,
owner-confirmed PYQs. The question set and 72-second-per-question deadline are fixed at start.
Answers save before the deadline without revealing keys. Finishing uses the chosen practice marking
(+2 with either −2/3 or no incorrect penalty; skips are zero). A changed question or key withholds the
entire score, and timeouts use only saved choices. Results remain local, create no XP/review cards,
and can be deleted through Study history. This is not a full-length or official exam score.
After a current scored local PYQ receipt, choose **Find local reading candidates**
to review lexical matches. Each displayed PDF edition is checked; opening a reader
page rechecks the receipt and edition. This is a read-only handoff, not proof of
relevance, a completed second pass, or an official answer. Return to the question
for an explicit retry and use the existing wording cues after solving.

**Statement count trainer** is a separate practice drill using explicitly invented station
premises and three claims. Choose how many are true; exact premise evidence and each
verdict appear after your first selection is submitted. It is not an official UPSC
question, score, or saved study record.

**Attempt strategy** is a separate hypothetical calculator: enter two equal-total
correct/wrong/skip scenarios and your own correct points and wrong deduction. It shows
exact fractions and their difference, not predicted UPSC marks or rank, and does not
save attempts, scores, or XP. An optional expected-value mode uses a shared total,
attempted count and your explicitly assumed accuracy percentage for each scenario.
It is an arithmetic expectation under assumptions, not inferred accuracy or a forecast.
Returning to PYQ Lab discards its inputs.

The mini-mock keeps its own keys hidden until finish; it does not lock other library or editor views
or provide anti-cheat. If the local clock moves behind the start or the most recent saved/cleared
choice, finishing pauses without losing the answers until the clock is corrected.

**CSAT numeracy, reasoning & reading** in PYQ Lab opens five or ten original practice exercises.
Choose percentages, ratios, time and work, averages, or mixed numeracy. The separate
**Logical ordering** topic gives five-person arrangements with one valid order.
**Reading comprehension** draws from ten short, authored fictional passages (repeated
sets may revisit them); the cited sentence and rationale appear only after submission.
Submit a choice to reveal the exact calculation or how each clue narrows the possible
orders. No official UPSC questions or marks, model, XP, or review cards are involved.
A set stays in sidecar memory for up to 45 minutes; restarting the app loses it.

## Credits

PYQ passage suggestions reuse the existing local library index powered by
[SQLite FTS5](https://www.sqlite.org/fts5.html) (public domain),
[pypdfium2](https://github.com/pypdfium2-team/pypdfium2) for extracted page text,
and the [PDF.js](https://github.com/mozilla/pdf.js) reader for opening the cited page.
No extra retrieval model, external PDF corpus, or answer key is bundled by this feature.
Missed-question scheduling reuses the existing [py-fsrs](https://github.com/open-spaced-repetition/py-fsrs)
scheduler (MIT); this feature introduces no scheduling dependency.

### Daily study coach and upstream credit

On **Today**, choose a local time and enable the daily brief. It prioritizes a waiting recall
gate, available reviews, or your next study block using the existing verified dashboard.
It runs on the open Today screen only, makes no model calls, and can be dismissed or turned off.

The default time and schedule wording reuse the unchanged MIT-licensed
[OpenBot schedule module](https://github.com/CopilotKit/OpenBot/blob/8884da6898dc21c8e5184349ce2a6471b2194ff9/shared/chief-of-staff-schedule.ts)
by CopilotKit, pinned at commit `8884da6898dc21c8e5184349ce2a6471b2194ff9`,
SHA-256 `6952a24346a32109e35be713bdf1f42866dca837cac1cb7db467dddf620c365d`.
The [full MIT license and copyright](apps/desktop/src/renderer/src/third-party/openbot/LICENSE)
are included alongside it. JARVIS does not install or run the OpenBot server.

**Optional text-only study chat:** open the AI study chat panel, enter the exact base URL
and model ID from your chosen OpenAI-compatible router, save it, then add its key through
the encrypted desktop secret store. Never put the API key in the URL. Each Ask requires
fresh approval to send only the typed question and verified aggregate counts. No
documents, notes, Telegram contents, automatic model requests or tool execution are
included. Keys are bound to a route generation: changing the URL/model retires its in-memory key;
returning to the former destination requires configuring a key again. A request already sent cannot
be retracted, but stale replies are discarded. The 12-second HTTP inactivity timeout is not a
total request deadline. FreeLLMAPI/other router
availability and quota are not guaranteed by this setup; test with your own configuration.

**Optional speech for a coach reply:** open the reply's speech panel, configure the exact
OpenAI-compatible speech base URL, model and voice, then save a separate key. Remove the
saved speech key before changing the route. The text preview and explicit checkbox are
required for each request. This uses the provider's `/audio/speech` endpoint in MP3 mode,
with bounded text and response sizes. Temporary returned data is available to manual playback,
never generated automatically; HTTPX has per-stage I/O timeouts (not a hard total deadline).
Tests use synthetic, non-playable header data; MIME and envelope validation are not decoder
or playback verification. Live provider output, credits and Windows playback remain unverified.
Revoked keys and changed route revisions discard in-flight responses; a network request already
sent before revocation cannot be undone.
### Focused lecture feed
The local owner-curated lecture queue is inspired by [NouTube](https://github.com/nonbili/NouTube)
(AGPL-3.0). No NouTube source, player, media, ad-blocking or download behavior is incorporated.
The feed uses direct official YouTube watch links, explicitly saved by the owner, with local
syllabus/revision/verified-coverage prioritization. It opens the official website in the
system browser only after a click. Source titles and mapping are owner-provided, not content-verified.

Optional upstream reference (independent project, not part of the JARVIS build):
[NouTube source at commit bd373026](https://github.com/nonbili/NouTube/tree/bd373026ab79f742c6d019fdb275847abbcfe214)
or its [unmodified source archive](https://github.com/nonbili/NouTube/archive/bd373026ab79f742c6d019fdb275847abbcfe214.tar.gz).
[Upstream license at that commit](https://github.com/nonbili/NouTube/blob/bd373026ab79f742c6d019fdb275847abbcfe214/LICENSE)
is AGPL-3.0, blob SHA 0ad25db4bd1d86c452db3f9602ccdbe172438f52. JARVIS does not
import, launch, modify, redistribute or endorse upstream playback features.

Optional AI ordering remains off until the owner previews a bounded prompt, sees the
saved coach destination and model, and confirms a one-request consent checkbox.
Only local candidate aliases, bounded owner-entered titles/topic IDs and evidence
labels are included in that prompt (shown verbatim). The existing coach transport
also sends its live aggregate study counters and recall status at dispatch.
Only an exact unique ordering of the previewed aliases is accepted; errors,
invented aliases or malformed output leave the deterministic local ordering.
No video discovery, provider fetching or watch-link creation occurs via the model.

### Optional code customization (work-order handoff)
JARVIS can prepare a code-only work order for manual review in an isolated OpenCode environment. OpenCode is an independent MIT-licensed project by [Anomaly/opencode](https://github.com/anomalyco/opencode); no source or dependency is embedded here. See [the handoff and isolation requirements](docs/OPENCODE-HANDOFF.md). This export does not run commands, publish branches, or authorize code changes.

The daily coach also delivers one **foreground in-app briefing** across JARVIS screens at
your selected local time. It reads the six daily study facts locally and records only the
delivery day on this device, without storing a second metrics history. Dismiss or turn off
from Today; scheduling stops while the app is closed. This is not a Windows background
service or always-running model, and no model credits are used by the daily briefing.
