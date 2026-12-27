# Feature re-audit — 2026-12-27

Source revision: `2a899b07eea2a0789c6ac5e94ce06a181d8e059b` (default branch). Historical snapshot: [#39](https://github.com/sidhantiitian17/UPSC_JARVIS/pull/39), 166 IDs, 112 built / 29 partial / 21 in-flight / 4 absent. Current catalogue has 168 unique IDs: M4.12 and M7.19 were added after #39. Neither is counted in the historical 166.

## Scope and method

Every catalogue ID is retained below. For unchanged rows, a current tracked source locator is resolved from the historical reference; this establishes file presence only, not the complete feature behavior. Rows with a specific follow-up state the narrower evidence. The 11 disputed rows received targeted source/spec/test inspection. Merged PR metadata was checked against GitHub, but merge alone is not a runtime pass. No fresh all-feature built count is asserted, and no implementation is authorized by this audit. Native Windows, full Electron, real PDFs, live provider/account behavior and 7-day acceptance remain unverified.

## Inventory — one row per ID

| ID | Historical status symbol | Current repository locator | Current evidence / limitation |
|---|---|---|---|
| M1.1 | ✅ | `apps/sidecar/src/jarvis/brain/context_pack.py` | Historical source locator still present; detailed acceptance not rerun |
| M1.2 | ✅ | `apps/sidecar/src/jarvis/llm/` | Historical source locator still present; detailed acceptance not rerun |
| M1.3 | ✅ | `apps/sidecar/src/jarvis/llm/policy.py` | Historical source locator still present; detailed acceptance not rerun |
| M1.4 | 🟡 | `apps/sidecar/src/jarvis/planner/next_study.py` | Merged #68; drift from enough evidence |
| M1.5 | 🟡 | `apps/sidecar/src/jarvis/planner/next_study.py` | Merged #68; owner-linked static gaps |
| M1.6 | ✅ | `apps/desktop/src/renderer/src/ask/` | Historical source locator still present; detailed acceptance not rerun |
| M1.7 | ✅ | `apps/desktop/src/renderer/src/ask/` | Historical source locator still present; detailed acceptance not rerun |
| M1.8 | ✅ | `apps/desktop/src/renderer/src/insights/weekly-brain-review.tsx` | Source present; weekly review |
| M1.9 | ✅ | `apps/desktop/src/main/web-assist.ts` | Historical source locator still present; detailed acceptance not rerun |
| M1.10 | 🟡 | `apps/sidecar/tests/` | Historical partial locator still present; exact remaining scope not certified |
| M2.1 | ✅ | `apps/desktop/src/renderer/src/syllabus/` | Historical source locator still present; detailed acceptance not rerun |
| M2.2 | ✅ | `apps/sidecar/src/jarvis/coverage/` | Historical source locator still present; detailed acceptance not rerun |
| M2.3 | ✅ | `apps/desktop/src/renderer/src/syllabus/syllabus-heatmap.tsx` | Source present |
| M2.4 | ✅ | `apps/sidecar/src/jarvis/coverage/service.py` | Historical source locator still present; detailed acceptance not rerun |
| M2.5 | ⏳ | `apps/sidecar/src/jarvis/planner/long_range.py` | Gap: capacity preview explicitly not completion forecast |
| M2.6 | ✅ | `apps/desktop/src/renderer/src/syllabus/` | Historical source locator still present; detailed acceptance not rerun |
| M2.7 | 🟡 | `apps/desktop/src/renderer/src/library/source-budget.tsx` | Focused source/test review; warning >3 accepted editions |
| M2.8 | ✅ | `apps/sidecar/src/jarvis/current_affairs/` | Historical source locator still present; detailed acceptance not rerun |
| M2.9 | 🟡 | `apps/sidecar/src/jarvis/review/cycles.py` | R1–R4 evidence present; not proof of mastery |
| M3.1 | ✅ | `apps/sidecar/src/jarvis/study/` | Historical source locator still present; detailed acceptance not rerun |
| M3.2 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M3.3 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M3.4 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M3.5 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M3.6 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M3.7 | ✅ | `apps/desktop/src/main/` | Historical source locator still present; detailed acceptance not rerun |
| M3.8 | 🟡 | `apps/desktop/src/renderer/src/today/start-ritual.tsx` | Focused source/test review; local two-minute preparation |
| M3.9 | ⏳ | `apps/desktop/src/renderer/src/today/shutdown-ritual.tsx` | Merged #25 |
| M3.10 | ✅ | `apps/desktop/src/renderer/src/settings/` | Historical source locator still present; detailed acceptance not rerun |
| M3.11 | ⏳ | `apps/desktop/src/main/pet/wellbeing-service.ts` | Merged #30; optional reminders |
| M3.12 | ✅ | `apps/sidecar/src/jarvis/planner/day_clock.py` | Historical source locator still present; detailed acceptance not rerun |
| M3.13 | ✅ | `apps/desktop/src/main/focus/` | Historical source locator still present; detailed acceptance not rerun |
| M4.1 | ✅ | `apps/desktop/src/renderer/src/library/` | Historical source locator still present; detailed acceptance not rerun |
| M4.2 | ✅ | `apps/desktop/src/renderer/src/library/` | Historical source locator still present; detailed acceptance not rerun |
| M4.3 | ✅ | `apps/desktop/src/renderer/src/library/` | Historical source locator still present; detailed acceptance not rerun |
| M4.4 | ✅ | `apps/sidecar/src/jarvis/study/` | Historical source locator still present; detailed acceptance not rerun |
| M4.5 | ✅ | `apps/desktop/src/renderer/src/library/` | Historical source locator still present; detailed acceptance not rerun |
| M4.6 | ✅ | `apps/sidecar/src/jarvis/routers/ext/reader_marks.py` | Historical source locator still present; detailed acceptance not rerun |
| M4.7 | ✅ | `apps/sidecar/src/jarvis/privacy/ext/reader_time.py` | Historical source locator still present; detailed acceptance not rerun |
| M4.8 | 🟡 | `apps/desktop/src/renderer/src/reader/pyq-relevance-panel.tsx` | Source present; relevance evidence, not mastery |
| M4.9 | 🟡 | `apps/desktop/src/main/mains-ocr-pdf.ts` | Historical partial locator still present; exact remaining scope not certified |
| M4.10 | 🟡 | `apps/desktop/src/renderer/src/review/` | Historical partial locator still present; exact remaining scope not certified |
| M5.1 | ✅ | `apps/desktop/src/renderer/src/review/` | Historical source locator still present; detailed acceptance not rerun |
| M5.2 | ✅ | `apps/desktop/src/renderer/src/review/` | Historical source locator still present; detailed acceptance not rerun |
| M5.3 | ✅ | `apps/desktop/src/renderer/src/gate/` | Historical source locator still present; detailed acceptance not rerun |
| M5.4 | 🟡 | `apps/sidecar/src/jarvis/review/risk.py` | Focused source/test review; #38/#68 retention estimates |
| M5.5 | ✅ | `apps/desktop/src/renderer/src/vault/` | Historical source locator still present; detailed acceptance not rerun |
| M5.6 | 🟡 | `apps/desktop/src/renderer/src/review/` | Historical partial locator still present; exact remaining scope not certified |
| M6.1 | ✅ | `apps/desktop/src/renderer/src/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M6.2 | ✅ | `apps/desktop/src/renderer/src/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M6.3 | ✅ | `apps/sidecar/src/jarvis/routers/pyq_explore.py` | Historical source locator still present; detailed acceptance not rerun |
| M6.4 | ✅ | `apps/desktop/src/renderer/src/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M6.5 | 🟡 | `apps/sidecar/src/jarvis/library/compare.py` | Partial; compare contract, full split-view scope not certified |
| M6.6 | ✅ | `apps/sidecar/src/jarvis/routers/pyq_lab.py` | Historical source locator still present; detailed acceptance not rerun |
| M6.7 | ✅ | `apps/sidecar/src/jarvis/pyq/insights.py` | Historical source locator still present; detailed acceptance not rerun |
| M6.8 | ✅ | `apps/sidecar/src/jarvis/routers/pyq_lab.py` | Historical source locator still present; detailed acceptance not rerun |
| M6.9 | 🟡 | `apps/desktop/src/renderer/src/pyq/` | Historical partial locator still present; exact remaining scope not certified |
| M6.10 | 🟡 | `apps/sidecar/src/jarvis/pyq/bouncers.py` | Focused source/test review; #69 owner-confirmed suggestions |
| M6.11 | ✅ | `apps/sidecar/src/jarvis/routers/pyq_lab.py` | Historical source locator still present; detailed acceptance not rerun |
| M6.12 | ✅ | `apps/desktop/src/renderer/src/insights/` | Historical source locator still present; detailed acceptance not rerun |
| M6.13 | 🟡 | `apps/desktop/src/renderer/src/pyq/attempt-strategy.ts` | Focused source/test review; hypothetical arithmetic |
| M6.14 | 🟡 | `apps/desktop/src/renderer/src/pyq/statement-count-panel.tsx` | Focused source/test review; #69 source-bound trainer |
| M6.15 | ✅ | `apps/sidecar/src/jarvis/pyq/candidate_themes.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.1 | ✅ | `apps/desktop/src/renderer/src/mains/` | Historical source locator still present; detailed acceptance not rerun |
| M7.2 | ✅ | `apps/desktop/src/renderer/src/mains/` | Historical source locator still present; detailed acceptance not rerun |
| M7.3 | ✅ | `apps/sidecar/src/jarvis/mains/paper_clock.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.4 | ⏳ | `apps/sidecar/src/jarvis/mains/ocr.py` | Merged #21; local OCR correction |
| M7.5 | ✅ | `apps/desktop/src/renderer/src/mains/` | Historical source locator still present; detailed acceptance not rerun |
| M7.6 | ✅ | `apps/desktop/src/renderer/src/mains/` | Historical source locator still present; detailed acceptance not rerun |
| M7.7 | ✅ | `apps/sidecar/src/jarvis/routers/ext/mains_eval.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.8 | ⏳ | `apps/desktop/src/renderer/src/mains/ocr-correction-practice.tsx` | Merged #21; correction practice |
| M7.9 | 🟡 | `apps/desktop/src/renderer/src/mains/` | Historical partial locator still present; exact remaining scope not certified |
| M7.10 | ✅ | `apps/sidecar/src/jarvis/routers/value_bank.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.11 | ✅ | `apps/sidecar/src/jarvis/privacy/ext/mains_daily.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.12 | 🟡 | `apps/desktop/src/renderer/src/mains/` | Historical partial locator still present; exact remaining scope not certified |
| M7.13 | 🟡 | `apps/desktop/src/renderer/src/mains/diagram-trainer.tsx` | Merged #67/#76; templates and timed practice |
| M7.14 | ✅ | `apps/sidecar/src/jarvis/routers/ext/mains_eval.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.15 | 🟡 | `apps/desktop/src/renderer/src/mains/essay-studio.tsx` | Focused source/test review; #67 structural workflow |
| M7.16 | 🟡 | `apps/desktop/src/renderer/src/mains/ethics-case-panel.tsx` | Focused source/test review; #67 rubric self-check |
| M8.1 | ✅ | `apps/sidecar/src/jarvis/current_affairs/` | Historical source locator still present; detailed acceptance not rerun |
| M8.2 | ✅ | `apps/sidecar/src/jarvis/current_affairs/digest.py` | Historical source locator still present; detailed acceptance not rerun |
| M8.3 | 🟡 | `apps/sidecar/src/jarvis/current_affairs/reading.py` | Focused source/test review; newspaper-mode code present |
| M8.4 | ✅ | `apps/sidecar/src/jarvis/current_affairs/` | Historical source locator still present; detailed acceptance not rerun |
| M8.5 | ✅ | `apps/sidecar/src/jarvis/privacy/ext/ca_daily.py` | Historical source locator still present; detailed acceptance not rerun |
| M8.6 | ✅ | `apps/sidecar/src/jarvis/current_affairs/monthly.py` | Historical source locator still present; detailed acceptance not rerun |
| M8.7 | ✅ | `apps/sidecar/src/jarvis/current_affairs/tracker.py` | Historical source locator still present; detailed acceptance not rerun |
| M8.8 | ✅ | `apps/sidecar/src/jarvis/current_affairs/` | Historical source locator still present; detailed acceptance not rerun |
| M8.9 | ⏳ | `apps/desktop/src/renderer/src/current-affairs/places-panel.tsx` | Merged #18; offline map |
| M8.10 | ✅ | `apps/sidecar/src/jarvis/current_affairs/notices.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.1 | ✅ | `apps/sidecar/src/jarvis/interview/profile.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.2 | ✅ | `apps/sidecar/src/jarvis/interview/profile.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.3 | ✅ | `apps/sidecar/src/jarvis/llm/interview_turn.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.4 | ✅ | `apps/desktop/src/renderer/src/interview/vision.ts` | Historical source locator still present; detailed acceptance not rerun |
| M9.5 | ✅ | `apps/sidecar/src/jarvis/interview/speech.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.6 | ✅ | `apps/sidecar/src/jarvis/interview/score.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.7 | ✅ | `apps/desktop/src/renderer/src/interview/coaching.tsx` | Historical source locator still present; detailed acceptance not rerun |
| M9.8 | ✅ | `apps/sidecar/src/jarvis/interview/home_facts.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.9 | ✅ | `apps/sidecar/src/jarvis/interview/opinion_drafts.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.10 | ✅ | `apps/sidecar/src/jarvis/interview/profile.py` | Historical source locator still present; detailed acceptance not rerun |
| M9.11 | 🟡 | `apps/desktop/src/renderer/src/screens/interview-screen.tsx` | Focused source/test review; static checklist |
| M10.1 | 🟡 | `apps/desktop/src/main/local-document-inbox.ts` | Historical partial locator still present; exact remaining scope not certified |
| M10.2 | ⏳ | `apps/sidecar/src/jarvis/routers/ext/official_downloads.py` | Merged #18; #73 retry fix |
| M10.3 | ⬜ | `apps/desktop/src/renderer/src/telegram/sign-in.tsx` | Merged #42; real account unverified |
| M10.4 | ⬜ | `apps/desktop/src/renderer/src/telegram/channel-picker.tsx` | Merged #42; real sync unverified |
| M10.5 | ⬜ | `apps/sidecar/src/jarvis/telegram/service.py` | Merged #42; rate-limit handling, live unverified |
| M10.6 | ⏳ | `apps/sidecar/src/jarvis/library/ingest.py` | Merged #41; local ingestion |
| M10.7 | ✅ | `apps/desktop/src/renderer/src/library/` | Historical source locator still present; detailed acceptance not rerun |
| M10.8 | ✅ | `apps/desktop/src/renderer/src/vault/` | Historical source locator still present; detailed acceptance not rerun |
| M11.1 | ✅ | `apps/desktop/src/main/ext/focus-browser.ts` | Historical source locator still present; detailed acceptance not rerun |
| M11.2 | ✅ | `apps/desktop/src/main/focus-ads.ts` | Historical source locator still present; detailed acceptance not rerun |
| M11.3 | ✅ | `apps/desktop/src/main/focus-ads.ts` | Historical source locator still present; detailed acceptance not rerun |
| M11.4 | ✅ | `apps/sidecar/src/jarvis/routers/ext/lecture_gate.py` | Historical source locator still present; detailed acceptance not rerun |
| M11.5 | ✅ | `apps/desktop/src/main/focus-ads.ts` | Historical source locator still present; detailed acceptance not rerun |
| M11.6 | ✅ | `apps/sidecar/src/jarvis/routers/ext/lecture_study.py` | Historical source locator still present; detailed acceptance not rerun |
| M11.7 | ✅ | `apps/sidecar/src/jarvis/routers/ext/lecture_study.py` | Historical source locator still present; detailed acceptance not rerun |
| M11.8 | ✅ | `apps/desktop/src/main/ext/focus-browser.ts` | Historical source locator still present; detailed acceptance not rerun |
| M12.1 | ✅ | `apps/sidecar/src/jarvis/gamification/` | Historical source locator still present; detailed acceptance not rerun |
| M12.2 | ✅ | `apps/sidecar/src/jarvis/gamification/` | Historical source locator still present; detailed acceptance not rerun |
| M12.3 | ⏳ | `apps/sidecar/src/jarvis/gamification/weekly.py` | Merged #20 |
| M12.4 | ⏳ | `apps/desktop/src/renderer/src/insights/study-journey.tsx` | Merged #20 |
| M12.5 | ✅ | `apps/desktop/src/main/pet/pet-service.ts` | Historical source locator still present; detailed acceptance not rerun |
| M12.6 | ✅ | `packages/shared/src/pet.ts` | Historical source locator still present; detailed acceptance not rerun |
| M12.7 | ⏳ | `apps/desktop/src/renderer/src/quotes/quote-popup.tsx` | Merged #31; verified only |
| M12.8 | ⏳ | `apps/desktop/src/renderer/src/insights/study-journey.tsx` | Merged #20; earned theme accents, not arbitrary skins |
| M13.1 | ✅ | `apps/sidecar/src/jarvis/planner/start_delay.py` | Historical source locator still present; detailed acceptance not rerun |
| M13.2 | ✅ | `apps/sidecar/src/jarvis/study/` | Historical source locator still present; detailed acceptance not rerun |
| M13.3 | ✅ | `apps/desktop/src/main/focus/` | Historical source locator still present; detailed acceptance not rerun |
| M13.4 | ✅ | `apps/sidecar/src/jarvis/planner/catch_up.py` | Historical source locator still present; detailed acceptance not rerun |
| M13.5 | ✅ | `apps/desktop/src/renderer/src/insights/` | Historical source locator still present; detailed acceptance not rerun |
| M13.6 | ✅ | `apps/sidecar/src/jarvis/guards/` | Historical source locator still present; detailed acceptance not rerun |
| M13.7 | ✅ | `apps/sidecar/src/jarvis/guards/` | Historical source locator still present; detailed acceptance not rerun |
| M13.8 | ⏳ | `apps/desktop/src/main/telegram-nudges.ts` | Merged #32; default off |
| M14.1 | ✅ | `apps/sidecar/src/jarvis/planner/backward_plan.py` | Historical source locator still present; detailed acceptance not rerun |
| M14.2 | ✅ | `apps/sidecar/src/jarvis/planner/day_clock.py` | Historical source locator still present; detailed acceptance not rerun |
| M14.3 | ✅ | `apps/sidecar/src/jarvis/planner/multiday.py` | Historical source locator still present; detailed acceptance not rerun |
| M14.4 | ✅ | `apps/sidecar/src/jarvis/planner/mock_calendar.py` | Historical source locator still present; detailed acceptance not rerun |
| M14.5 | ✅ | `apps/sidecar/src/jarvis/planner/last_sixty.py` | Historical source locator still present; detailed acceptance not rerun |
| M15.1 | ✅ | `apps/desktop/src/renderer/src/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M15.2 | ✅ | `apps/desktop/src/renderer/src/csat/` | Historical source locator still present; detailed acceptance not rerun |
| M15.3 | 🟡 | `apps/desktop/src/renderer/src/insights/` | Historical partial locator still present; exact remaining scope not certified |
| M15.4 | ✅ | `apps/desktop/src/renderer/src/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M15.5 | ✅ | `apps/sidecar/src/jarvis/external_mocks/` | Historical source locator still present; detailed acceptance not rerun |
| M16.1 | ✅ | `apps/sidecar/src/jarvis/study_backup.py` | Historical source locator still present; detailed acceptance not rerun |
| M16.2 | ✅ | `apps/desktop/src/main/secret-store.ts` | Historical source locator still present; detailed acceptance not rerun |
| M16.3 | ✅ | `apps/desktop/src/renderer/src/privacy/` | Historical source locator still present; detailed acceptance not rerun |
| M16.4 | 🟡 | `apps/desktop/src/renderer/src/i18n/` | Partial; Hindi delivery owned by Dot; native parity unverified |
| M16.5 | ⏳ | `apps/desktop/src/renderer/src/screens/platform-status.tsx` | Merged #19; AI usage |
| M16.6 | ✅ | `apps/sidecar/src/jarvis/llm/` | Historical source locator still present; detailed acceptance not rerun |
| M16.7 | ⏳ | `apps/desktop/src/renderer/src/screens/platform-status.tsx` | Merged #19; component versions, not automatic updater |
| M16.8 | ⏳ | `apps/desktop/src/renderer/src/screens/platform-status.tsx` | Merged #19; report wrong |
| M1.11 | 🟡 | `tools/brain/` | Historical partial locator still present; exact remaining scope not certified |
| M1.12 | 🟡 | `apps/sidecar/tests/` | Historical partial locator still present; exact remaining scope not certified |
| M2.10 | ✅ | `apps/sidecar/src/jarvis/mains/sociology_grounded.py` | Historical source locator still present; detailed acceptance not rerun |
| M3.14 | ⏳ | `apps/desktop/src/renderer/src/slots/insights.bottom.30.focus-day.tsx` | Merged #18; local focus day view, ActivityWatch weekly scope not certified |
| M4.11 | 🟡 | `apps/desktop/src/main/mains-ocr-pdf.ts` | Historical partial locator still present; exact remaining scope not certified |
| M4.12 | Added later | `apps/sidecar/src/jarvis/library/same_topic.py` | Later addition; real-book matching remains imperfect |
| M5.7 | ✅ | `apps/desktop/src/renderer/src/vault/` | Historical source locator still present; detailed acceptance not rerun |
| M5.8 | ✅ | `apps/desktop/src/renderer/src/syllabus/syllabus-mind-map.tsx` | Source present |
| M5.9 | ⏳ | `apps/desktop/src/renderer/src/insights/fsrs-calibration.tsx` | Merged #17; held-out calibration gate |
| M6.16 | ✅ | `datasets/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M6.17 | ✅ | `tools/pyq/` | Historical source locator still present; detailed acceptance not rerun |
| M7.17 | ✅ | `apps/sidecar/src/jarvis/mains/sociology_grounded.py` | Historical source locator still present; detailed acceptance not rerun |
| M7.18 | ⬜ | `apps/desktop/src/renderer/src/mains/diagram-trainer.tsx` | SVG timed/editable alternative; Excalidraw not used; save explicit |
| M7.19 | Added later | `apps/sidecar/src/jarvis/routers/ext/topper_answers.py` | Later addition; links only |
| M12.9 | ⏳ | `apps/sidecar/src/jarvis/quotes.py` | Merged #31; owner-reviewed source |
| M12.10 | ⏳ | `apps/desktop/src/main/pet/wellbeing-service.ts` | Merged #30; default-off |
| M16.9 | ⏳ | `apps/sidecar/src/jarvis/review/phone_export.py` | APKG and TSV export source present; format regression tests exist; actual Anki import unverified |
| M16.10 | ✅ | `apps/desktop/build/windows_stage.py` | Historical source locator still present; detailed acceptance not rerun |

## Eleven disputed partials — focused inspection

Tests below are existing regression sources. The selected backend regression subset was rerun; renderer tests were inspected, not run in this audit.

### M2.7 — Source budget
- Code: `apps/desktop/src/renderer/src/library/source-budget.tsx`
- Regression: `apps/desktop/src/renderer/src/screens/library-source-budget.test.tsx`
- Finding: Warns when more than three unique accepted document editions attach to a topic. #68 also includes this signal in next-study suggestions. No automatic source deletion or planner change; real large-library load not measured.

### M3.8 — Two-minute start ritual
- Code: `apps/desktop/src/renderer/src/today/start-ritual.tsx`
- Regression: `apps/desktop/src/renderer/src/today/start-ritual.test.tsx`
- Finding: Local warm-up and cancellation; no study session, XP or verified time. Does not automatically start a study session; no remaining functional gap against the spec identified.

### M5.4 — Forgetting risk
- Code: `apps/sidecar/src/jarvis/review/risk.py`
- Regression: `apps/sidecar/tests/test_review_risk.py`
- Finding: Eligible prior FSRS state grouped by syllabus; due and modeled risk distinct, invalid/unknown stays unknown. Not proof of recall/mastery; real calibration and native acceptance not independently measured.

### M6.10 — Bouncer set
- Code: `apps/sidecar/src/jarvis/pyq/bouncers.py`
- Regression: `apps/sidecar/tests/test_pyq_bouncers.py`
- Finding: Owner-curated labels bound to verified current PYQ revision. #69 adds skip-signal suggestions; no auto-confirmation. Authentic coverage/skip-training efficacy not verified.

### M6.13 — Attempt strategy
- Code: `apps/desktop/src/renderer/src/pyq/attempt-strategy.ts`
- Regression: `apps/desktop/src/renderer/src/pyq/attempt-strategy.test.ts`
- Finding: Same hypothetical paper and exact rational points; optional expected value from explicitly supplied accuracy. No inferred accuracy or predicted UPSC marks, no recorded attempt.

### M6.14 — Statement count
- Code: `apps/desktop/src/renderer/src/pyq/statement-count-panel.tsx`
- Regression: `apps/desktop/src/renderer/src/pyq/statement-count-panel.test.tsx`
- Finding: Source-bound generation, no round without an eligible studied source, reveal on submit/skip, stale edition refused. Coverage depends on native readable book lines; real corpus not evaluated.

### M7.13 — Diagram practice
- Code: `apps/desktop/src/renderer/src/mains/diagram-trainer.tsx`
- Regression: `apps/desktop/src/renderer/src/mains/diagram-trainer.test.tsx`
- Finding: Four templates, suggested from intent, timed sketch and accessible label editor. M7.18 uses SVG rather than Excalidraw; explicit scene save only, not assessed answer quality.

### M7.15 — Essay
- Code: `apps/desktop/src/renderer/src/mains/essay-studio.tsx`
- Regression: `apps/sidecar/tests/test_mains_coach.py`
- Finding: Brainstorm/outline/draft/check/rewrite structural flow; review-ready is not complete without evaluation receipt. No grade from the structural checklist; real learner efficacy not tested.

### M7.16 — Ethics
- Code: `apps/desktop/src/renderer/src/mains/ethics-case-panel.tsx`
- Regression: `apps/sidecar/tests/test_mains_coach.py`
- Finding: Stakeholders/dilemma/options/decision/trade-offs, met/missing/unreviewed rather than numerical grade. Self-check is not evaluator validation.

### M8.3 — Newspaper window
- Code: `apps/sidecar/src/jarvis/current_affairs/reading.py`
- Regression: `apps/sidecar/tests/test_current_affairs_reading.py`
- Finding: Explicit newspaper mode freezes up to 15 useful saved headlines for 35 minutes and stops review marks on expiry. Legacy full window remains separate. This is not automatic publisher access; current source contains behavior even while #70 remains open.

### M9.11 — Interview checklist
- Code: `apps/desktop/src/renderer/src/screens/interview-screen.tsx`
- Regression: `apps/desktop/src/renderer/src/interview-room.test.tsx`
- Finding: Optional quiet spot/eye-level setup, lighting and clothing guidance. No camera/microphone activation or automated assessment. Static checklist matches original scope.

## Follow-up gaps and ownership

- M2.5: no actual completion forecast; current planner explicitly rejects that interpretation. Owner/Spark should decide whether to expand scope.
- M3.14: local whole-day focus view is merged; external ActivityWatch weekly integration is not established.
- M7.18: implemented SVG alternative, no Excalidraw dependency. Do not replace solely to match the old library name.
- M16.7: version reporting exists, automatic updater not established. M16.9: APKG and TSV materialization exist with digest-checked preview and stable note IDs; actual Anki mobile import not verified.
- M16.4: deliberate partial/unknown native parity; Dot owns related PRs, no Hindi implementation or review here.
- Remaining historical partial rows have source locators, not a conclusive end-to-end acceptance pass. Verify before commissioning implementation; Spark owns newly identified functional gaps.

## Verification gates

No new application behavior, migrations, packages, API contract, private material or credentials. Local report consistency checks: 3 passed (original 166 + two additions, one valid source locator per ID, 11 focused findings, catalogue and guide linkage); the baseline failed all three checks. Existing backend regression run on the source revision: 29 passed (next-study, review risk, bouncers, Mains coach, current affairs reading) + 13 passed (PYQ trainers) + 5 passed (phone pack and revision export). One existing Starlette/httpx deprecation warning per run; no failures. Renderer suites and full CI not run in this audit. Independently rerun applicable project suites and native acceptance before any release. This report is not a release sign-off.
