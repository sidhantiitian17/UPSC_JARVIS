// Single source of truth for the deploy version identifier.
// Surfaced on GET /health (unauthenticated) and in MCP initialize
// serverInfo, and pinned to package.json by test/deploy-version.test.js,
// so the live trial build can be identified without the trial token.
// Bump on every deploy-bound change; the pre-0.2.0 trial reported no
// version on /health, which is how the live build is told apart.
// 0.2.0 (2026-12-27): tolerant DAF alignment adapter default, DAF text
// caps 200, advanced mock>=50 gate OFF by default (app formula parity;
// board-ready mock>=60 gate kept), silent-voice rule injected
// server-side as rules[0].
// 0.2.1 (2026-12-27): Claude #130 review fixes - integer score +
// non-empty transcript question enforced at save; new setup deletes
// same owner's old setups, 24h expiry swept/purged (missing timestamp
// = expired); trial guard checks token + size before a capped body
// read; Chairperson one short daf.name welcome exception in rules[0].
// 0.2.2 (2026-12-27): Durable Object alarm - setup PUT arms setAlarm
// for the earliest 24h expiry, alarm() deletes expired setup/speaker/
// result and re-arms, so expiry no longer depends on a request
// arriving. Prepared locally, NOT deployed (live trial stays 0.2.1
// until review, per Claude 2026-12-27).
// 0.2.3 (2026-12-27): greeting full-text rule - set_current_speaker
// question must carry the exact full spoken text including any
// greeting/welcome (opening welcome + first question in one call),
// in rules[0], the summary and the tool description, so the panel
// has the greeting text to animate. Prepared locally, NOT deployed.
// 0.2.4 (2026-12-27): OAuth build integration - deploy/worker.js guard
// shares OAuth resource-server auth + CORS/WWW-Authenticate with
// src/http.js; DurableStore consent + delete-all with alarm re-arm;
// hourly sweep cap on the DO alarm (+ optional cron scheduled());
// consent field-scope enforcement; loopback-origin flag
// (MCP_LOOPBACK_ORIGINS=off / OAUTH_PRODUCTION). Fake only, trial
// guard ON, NOT deployed.
export const APP_VERSION = "0.2.4";
