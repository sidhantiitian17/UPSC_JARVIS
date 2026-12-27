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
export const APP_VERSION = "0.2.0";
