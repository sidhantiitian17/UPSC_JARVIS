// Workers-style fetch handler: `export default { fetch }`.
// Uses only Web APIs (Request/Response/URL), so the same module runs on
// Cloudflare Workers later and under the local Node adapter today.
// Routes:
//   POST   /mcp                    MCP JSON-RPC (the three tools)
//   PUT    /app/setup              contract v1 (PR #86): app writes the setup
//   GET    /app/now?interview_id=  contract: current speaker, polled every 1s
//   GET    /app/result?interview_id= contract: saved result
//   DELETE /app/data?interview_id= contract: remove everything (2xx if absent)
//   GET    /state?session_id=...   legacy panel feed (pre-contract prototype)
//   DELETE /session?session_id=... legacy delete path
//   GET    /health                 liveness
// Contract answers are JSON, <= 300 KB, no redirects; 404 = not there yet,
// 401 = wrong bearer code. Unfetched app data expires after a day.
//
// Auth + owner: the bearer credential identifies the OWNER whose setups a
// no-id get_interview_setup may pick from; PUT /app/setup stamps that owner
// on the session (owner_id, internal — never in the setup body). Modes:
//   env.MCP_OWNER_TOKENS  JSON object {"<owner_id>": "<token>", ...} (or the
//                         same as an object): each token is one owner. This
//                         is the multi-owner prototype model; production
//                         replaces it with the OAuth token's `sub`.
//   env.MCP_TEST_TOKEN    single shared token = a single owner
//                         (env.MCP_OWNER_ID, else "test-token-owner").
//   neither set           open localhost mode, owner "local" (or
//                         env.MCP_OWNER_ID); only acceptable with fake data.
// Local prototype only — production must use OAuth 2.0 (see DESIGN.md). No
// token is hardcoded anywhere. Malformed owner config fails closed (401).
//
// Origin is always validated when present (MCP Streamable HTTP MUST, DNS-
// rebinding defence): browsers send Origin, MCP clients normally do not.
// Default allowlist is loopback origins; extend via env.MCP_ALLOWED_ORIGINS
// (comma-separated exact origins) when a browser panel needs access.

import { handleMcpMessage, SUPPORTED_PROTOCOL_VERSIONS } from "./mcp.js";
import { serialized, LOCAL_OWNER_ID } from "./tools.js";
import {
  APP_MAX_BYTES, INTERVIEW_ID_RE, validateSetup, ContractError, isExpiredAppSession,
} from "./app-contract.js";
import { normalizeSetupForContract } from "./daf-alignment.js";
import { APP_VERSION } from "./version.js";
import { authenticateOAuth, oauthConfigured, protectedResourceMetadata, SCOPES } from "./oauth.js";
import {
  validateConsentBody, consentCurrent, consentMissingGroups,
  presentFieldGroups, CONSENT_VERSION,
} from "./consent.js";

export const MAX_BODY_BYTES = 256 * 1024;

// Streaming capped JSON body reader (audit M2, 2026-12-29): the cap is
// enforced WHILE reading, so a streamed/chunked body with no (or a
// lying) content-length cannot make the handler buffer or parse more
// than maxBytes; on overflow the stream is cancelled and the caller
// answers 413 before any parse/validation. Memory stays bounded by
// maxBytes + one chunk. Returns { value } on success, { tooLarge }
// over the cap, { parseError } for empty/invalid JSON.
export async function readJsonBodyCapped(request, maxBytes) {
  // Fast path only: a truthful oversize header is refused unread.
  // The streaming count below is the actual enforcement.
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    return { tooLarge: true };
  }
  let text;
  if (request.body?.getReader) {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    text = new TextDecoder().decode(bytes);
  } else {
    // No readable stream (test doubles): still cap before parse.
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > maxBytes) return { tooLarge: true };
    text = new TextDecoder().decode(bytes);
  }
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { parseError: true };
  }
}

// Monotonic per-process setup sequence: breaks "latest waiting setup" ties
// when two setups land in the same millisecond (app_setup_at_ms alone
// cannot order them). Internal only; never returned to app or agent.
let appSetupSeq = 0;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const validOwnerId = (v) =>
  typeof v === "string" && v.trim() !== "" && v.length <= 128 &&
  !/[\u0000-\u001f\u007f]/.test(v);

function tokenMatches(given, expected) {
  if (given.length !== expected.length) return false;
  let diff = 0; // constant-time-ish compare
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// env.MCP_OWNER_TOKENS -> Map token -> owner_id, or null when unset.
// Malformed config returns an empty map (configured, nobody authorized):
// fail closed rather than silently dropping to open/single-token mode.
// A token shared by two owners is ambiguous and authorizes neither.
function ownerTokenMap(env) {
  const raw = env?.MCP_OWNER_TOKENS;
  if (raw === undefined || raw === null || raw === "") return null;
  let parsed = raw;
  if (typeof raw === "string") {
    try { parsed = JSON.parse(raw); } catch { return new Map(); }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
  const byToken = new Map();
  for (const [ownerId, token] of Object.entries(parsed)) {
    if (!validOwnerId(ownerId) || typeof token !== "string" || token === "") {
      return new Map(); // one bad entry poisons the config; fail closed
    }
    byToken.set(token, byToken.has(token) ? null : ownerId);
  }
  return byToken;
}

// Resolve the request's auth/session context: { ok, owner_id,
// owner_explicit }. owner_explicit distinguishes an authenticated owner
// (no waiting setup -> SETUP_NOT_FOUND) from the open localhost flow
// (legacy fake-setup fallback). See header comment for the three modes.
async function authContext(request, env, requiredScope) {
  // Fail closed on partial OAuth config: any OAUTH_* setting present
  // without an issuer is a misconfiguration (503), never a silent
  // fallback to legacy token / open localhost mode.
  const partialOAuth = !oauthConfigured(env) && env &&
    Object.entries(env).some(([k, v]) =>
      k.startsWith("OAUTH_") && v !== undefined && v !== null && v !== "");
  if (partialOAuth) {
    return { ok: false, status: 503, error: "misconfigured" };
  }
  if (oauthConfigured(env)) {
    const auth = await authenticateOAuth(request, env, requiredScope);
    return auth.ok ? auth : { ok: false, status: auth.status, error: auth.error };
  }
  const configuredOwner = env?.MCP_OWNER_ID;
  if (configuredOwner !== undefined && !validOwnerId(configuredOwner)) {
    return { ok: false }; // malformed owner config: fail closed
  }
  const given = request.headers.get("authorization") ?? "";
  const bearer = given.startsWith("Bearer ") ? given.slice("Bearer ".length) : null;

  const byToken = ownerTokenMap(env);
  if (byToken) {
    let ownerId = null;
    if (bearer !== null) {
      for (const [token, owner] of byToken) {
        if (tokenMatches(bearer, token)) ownerId = owner; // null if ambiguous
      }
    }
    return ownerId
      ? { ok: true, owner_id: ownerId, owner_explicit: true }
      : { ok: false };
  }
  const token = env?.MCP_TEST_TOKEN;
  if (token) {
    return bearer !== null && tokenMatches(bearer, token)
      ? { ok: true, owner_id: configuredOwner ?? "test-token-owner", owner_explicit: true }
      : { ok: false };
  }
  // Local-only open mode; see header comment.
  return {
    ok: true,
    owner_id: configuredOwner ?? LOCAL_OWNER_ID,
    owner_explicit: configuredOwner !== undefined,
  };
}
const authorized = async (request, env) => (await authContext(request, env)).ok;
// RFC 9728: 401 (and scope 403) point MCP clients at the protected-
// resource metadata so they can discover the authorization server.
// Shared with deploy/worker.js guard responses.
export function wwwAuthenticate(request, env, auth = {}) {
  if (!oauthConfigured(env)) return null;
  const meta = new URL("/.well-known/oauth-protected-resource",
    request.url).toString();
  let value = `Bearer resource_metadata="${meta}"`;
  if ((auth.status ?? 401) === 403) value += ', error="insufficient_scope"';
  return value;
}
export function authFail(request, env, auth) {
  const status = auth.status ?? 401;
  const res = json({ error: auth.error ?? "unauthorized" }, status);
  const challenge = (status === 401 || status === 403)
    ? wwwAuthenticate(request, env, auth) : null;
  if (!challenge) return res;
  const headers = new Headers(res.headers);
  headers.set("www-authenticate", challenge);
  return new Response(res.body, { status, headers });
}

const LOOPBACK_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
// Loopback origins are a local-dev convenience. Production turns them
// off explicitly (MCP_LOOPBACK_ORIGINS=off) and OAUTH_PRODUCTION=1
// implies off, so a public deploy never trusts a localhost page.
export const loopbackOriginsAllowed = (env) =>
  env?.MCP_LOOPBACK_ORIGINS !== "off" && env?.OAUTH_PRODUCTION !== "1";
export function originAllowed(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser client
  if (loopbackOriginsAllowed(env) && LOOPBACK_ORIGIN.test(origin)) return true;
  const extra = (env?.MCP_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return extra.includes(origin);
}

// CORS: exact-origin allowlist, echoed origin (never *), real preflight.
// Origin is defence-in-depth, never authentication.
export function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  if (!origin || !originAllowed(request, env)) return {};
  return { "access-control-allow-origin": origin, "vary": "Origin",
    // Browser MCP clients must be able to read the auth challenge.
    "access-control-expose-headers": "WWW-Authenticate" };
}
export function withCors(request, env, response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders(request, env))) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

export function createFetchHandler(store) {
  return async function fetchHandler(request, env = {}) {
    try {
      return withCors(request, env, await route(request, env));
    } catch {
      return json({ error: "internal" }, 500); // never leak internals
    }
  };

  async function route(request, env = {}) {
    const url = new URL(request.url);
    if (!originAllowed(request, env)) return json({ error: "forbidden origin" }, 403);
    if (request.method === "OPTIONS" &&
        (url.pathname === "/mcp" || url.pathname.startsWith("/app/"))) {
      const origin = request.headers.get("origin");
      if (!origin) return json({ error: "origin required" }, 403);
      return new Response(null, { status: 204, headers: {
        "cache-control": "no-store",
        "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type, MCP-Protocol-Version",
        "access-control-expose-headers": "WWW-Authenticate",
        "access-control-max-age": "600",
      } });
    }
    if (url.pathname === "/.well-known/oauth-protected-resource" &&
        request.method === "GET") {
      return json(protectedResourceMetadata(env, request.url));
    }

    if (url.pathname === "/health" && request.method === "GET") {
      // Version is public on purpose: identifies the live build
      // without the trial token (pre-0.2.0 builds omit the field).
      return json({ ok: true, service: "upsc-jarvis-mcp-interview-prototype",
        version: APP_VERSION, fake_data_only: true });
    }

    if (url.pathname === "/mcp") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      const auth = await authContext(request, env);
      if (!auth.ok) return authFail(request, env, auth);
      const proto = request.headers.get("mcp-protocol-version");
      if (proto && !SUPPORTED_PROTOCOL_VERSIONS.includes(proto)) {
        return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Unsupported MCP-Protocol-Version" } }, 400);
      }
      if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
        return json({ error: "content-type must be application/json" }, 415);
      }
      const accept = request.headers.get("accept");
      if (accept && !accept.includes("application/json") && !accept.includes("*/*")) {
        return json({ error: "accept must include application/json" }, 406);
      }
      const mcpBody = await readJsonBodyCapped(request, MAX_BODY_BYTES);
      if (mcpBody.tooLarge) {
        return json({ error: "request body too large" }, 413);
      }
      if (mcpBody.parseError) {
        return json(
          { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
          400,
        );
      }
      const msg = mcpBody.value;
      // Batch arrays are not supported by this skeleton; fail loudly.
      if (Array.isArray(msg)) {
        return json(
          { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests not supported" } },
          400,
        );
      }
      if (auth.scopes && msg.method === "tools/call") {
        const need = msg.params?.name === "get_interview_setup"
          ? SCOPES.read : SCOPES.write;
        if (!auth.scopes.has(need)) return json({ error: "insufficient scope" }, 403);
      }
      // The header carries the version negotiated at initialize; it gates
      // post-2025-03-26 result fields (structuredContent) in the dispatcher.
      const response = await handleMcpMessage(store, msg, {
        protocolVersion: proto ?? undefined,
        // Owner from the credential, never from the message: scopes the
        // no-id get_interview_setup lookup to this owner's setups.
        authContext: { owner_id: auth.owner_id, owner_explicit: auth.owner_explicit },
      });
      if (response === null) return new Response(null, { status: 202 }); // notification
      return json(response);
    }


    // ---- Contract v1 app routes (PR #86 docs/interview-room-protocol.md) ----
    if (url.pathname.startsWith("/app/")) {
      const scope = url.pathname === "/app/consent" ? SCOPES.consent
        : url.pathname.startsWith("/app/data") ? SCOPES.delete : SCOPES.setup;
      const auth = await authContext(request, env, scope);
      if (!auth.ok) return authFail(request, env, auth);

      if (url.pathname === "/app/consent") {
        if (!store.getConsent) return json({ error: "not found" }, 404);
        if (request.method === "GET") {
          const record = await store.getConsent(auth.owner_id);
          return json({ ok: true, version: CONSENT_VERSION,
            consented: consentCurrent(record),
            granted_at: record?.granted_at ?? null,
            withdrawn_at: record?.withdrawn_at ?? null });
        }
        if (request.method === "PUT") {
          const consentBody = await readJsonBodyCapped(request, MAX_BODY_BYTES);
          if (consentBody.tooLarge) {
            return json({ error: "request body too large" }, 413);
          }
          if (consentBody.parseError) {
            return json({ error: "invalid json" }, 400);
          }
          const body = consentBody.value;
          const { record, error } = validateConsentBody(body);
          if (error) return json({ error }, 400);
          // Serialized with setup PUT / withdrawal: a grant can never
          // interleave halfway through a revocation (Dot review).
          await serialized(() => store.putConsent(auth.owner_id, {
            ...record, granted_at: new Date().toISOString(), withdrawn_at: null }));
          return json({ ok: true, version: CONSENT_VERSION, consented: true });
        }
        if (request.method === "DELETE") {
          // Withdrawal = stop sends + delete-all, one action, idempotent.
          // The whole read-mark-delete runs inside the serialized lock:
          // a concurrent "own" setup PUT either lands first (and is
          // deleted here) or sees the withdrawn record and is refused.
          // It can never slip in between mark and delete-all.
          const deleted = await serialized(async () => {
            const prev = await store.getConsent(auth.owner_id);
            await store.putConsent(auth.owner_id, {
              version: prev?.version ?? CONSENT_VERSION,
              scope_of_fields: prev?.scope_of_fields ?? [],
              granted_at: prev?.granted_at ?? null,
              withdrawn_at: new Date().toISOString() });
            return store.deleteAllForOwner
              ? store.deleteAllForOwner(auth.owner_id) : 0;
          });
          return json({ ok: true, consented: false, deleted });
        }
        return json({ error: "GET, PUT or DELETE only" }, 405);
      }
      if (url.pathname === "/app/data/all") {
        if (request.method !== "DELETE") return json({ error: "DELETE only" }, 405);
        // No delete-all implementation = 501, never a fake ok/deleted:0.
        // A store that keeps consent records must also be able to delete
        // them, or delete-all would leave personal data behind.
        if (!store.deleteAllForOwner ||
            (store.getConsent && !store.deleteConsent)) {
          return json({ error: "delete-all not implemented" }, 501);
        }
        const deleted = await serialized(async () => {
          const n = await store.deleteAllForOwner(auth.owner_id);
          // Delete-all means ALL: the consent record goes too (unlike
          // consent withdrawal, which keeps a withdrawn_at audit record).
          if (store.deleteConsent) await store.deleteConsent(auth.owner_id);
          return n;
        });
        return json({ ok: true, deleted });
      }

      if (url.pathname === "/app/setup") {
        if (request.method !== "PUT") return json({ error: "PUT only" }, 405);
        // Byte cap enforced while streaming, before parse (M2); this
        // replaces the old content-length + post-parse stringify
        // checks, which a chunked body bypassed into unbounded parse.
        const setupBody = await readJsonBodyCapped(request, APP_MAX_BYTES);
        if (setupBody.tooLarge) {
          return json({ error: "request body too large" }, 413);
        }
        if (setupBody.parseError) {
          return json({ error: "invalid json" }, 400);
        }
        const body = setupBody.value;
        // DAF alignment adapter (tolerant default): free-text
        // optional/service normalize before the strict validator;
        // advanced mock gate is OFF by default (app parity), a
        // board-ready claim without mock >= 60 still warns. Canonical
        // stored shape is unchanged. It never touches candidate
        // (trial guard stays in deploy/worker.js).
        const aligned = normalizeSetupForContract(body);
        let setup;
        try { setup = validateSetup(aligned.setup); } catch (err) {
          if (err instanceof ContractError) return json({ error: err.message }, 400);
          throw err;
        }
        const id = setup.interview_id;
        // Consent gate + owner check + mutation are ONE serialized
        // unit (Dot review): two owners PUTting the same interview_id
        // cannot both pass the owner check, and a consent withdrawal
        // cannot slip between the consent check and the store.
        // Consent gate (audit M1, 2026-12-29): keyed on personal
        // field-group PRESENCE, never on the candidate label alone.
        // The server cannot tell invented DAF from real DAF, so any
        // setup carrying daf/profile/syllabus_coverage/
        // preparation_level/topics needs a current consent record
        // covering every group present — labelled "fake", "own", or
        // unlabelled. The "own" label can only ADD the gate (an own
        // setup with no personal groups is still gated), never remove
        // it. The invented-trial flow is preserved consent-first: the
        // app PUTs /app/consent covering the groups it will send,
        // then the fake setup. A setup with no personal groups needs
        // no consent. Open-localhost mode (no explicit owner) stays
        // ungated for local development with fake data. The trial
        // guard in deploy/worker.js still refuses "own" on shared
        // endpoints until sign-off; this is the second lock, not a
        // lift, and the trial guard stays ON.
        const putResult = await serialized(async () => {
        if (auth.owner_explicit &&
            (setup.candidate === "own" || presentFieldGroups(setup).length > 0)) {
          const record = store.getConsent
            ? await store.getConsent(auth.owner_id) : null;
          if (!consentCurrent(record)) {
            return json({ error: "CONSENT_REQUIRED" }, 403);
          }
          const missing = consentMissingGroups(record, setup);
          if (missing.length) {
            return json(
              { error: `CONSENT_SCOPE: consent does not cover ${missing.join(", ")}` },
              403);
          }
        }
        const existing = await store.getSession(id);
        if (existing && (existing.owner_id ?? LOCAL_OWNER_ID) !== auth.owner_id) {
          return json({ error: "not there yet" }, 404); // no mutation
        }
          // Claude #130: an old setup may carry a real daf.name, so it
          // must not persist. A new setup deletes every OTHER app setup
          // of the same owner (with its speaker + results), and sweeps
          // any owner's expired (>24h) setups while it is here.
          if (store.listSessions) {
            for (const old of await store.listSessions()) {
              if (!old.app_setup || old.session_id === id) continue;
              const sameOwner =
                (old.owner_id ?? LOCAL_OWNER_ID) === auth.owner_id;
              if (sameOwner || isExpiredAppSession(old)) {
                await store.deleteSession(old.session_id);
              }
            }
          }
          // A new setup replaces the old one and removes old speaker+result.
          await store.clearSpeakerAndResults(id);
          await store.putSession({
            session_id: id,
            // Owner from the PUT credential (auth context), not the body:
            // scopes the no-id get_interview_setup lookup. A replacement
            // setup re-stamps the owner of whoever PUT it.
            owner_id: auth.owner_id,
            created_at: new Date().toISOString(),
            app_setup: setup,
            app_setup_at_ms: Date.now(),
            app_setup_seq: ++appSetupSeq,
            // Internal legacy-shaped snapshot so pre-contract code paths
            // (panel/rubric lookups) keep working; never returned as-is.
            setup_snapshot: {
              candidate: { display_name: setup.daf?.name ?? "", daf_summary:
                [setup.profile.map((x) => `${x.about}: ${x.line}`).join("\n"),
                 setup.daf ? `daf: ${JSON.stringify(setup.daf)}` : ""]
                  .filter(Boolean).join("\n") },
              panel: setup.board.map((m) => ({ id: m.member, name: m.plate })),
              rubric: setup.rubric.criteria.map((c) => ({
                criterion: c.id, max_marks: 100, guidance: c.looks_at })),
              board_settings: { duration_min: setup.minutes,
                language_mode: setup.language, strictness: setup.style },
              instructions: setup.rules.join("\n"),
            },
          });
        return json({ ok: true, interview_id: id,
          ...(aligned.warnings.length ? { warnings: aligned.warnings } : {}) });
        });
        return putResult;
      }

      const interviewId = url.searchParams.get("interview_id");
      if (!interviewId) return json({ error: "interview_id query param required" }, 400);

      if (url.pathname === "/app/data") {
        if (request.method !== "DELETE") return json({ error: "DELETE only" }, 405);
        // Any 2xx, also when there was nothing (contract) — cleanup must
        // never fail the app, even for an id we never saw.
        // Owner check + delete atomic: a setup replaced by another
        // owner between check and delete must never be deleted here.
        const deleted = await serialized(async () => {
          const victim = await store.getSession(interviewId);
          const mine = !victim ||
            (victim.owner_id ?? LOCAL_OWNER_ID) === auth.owner_id;
          return mine ? store.deleteSession(interviewId) : false;
        });
        return json({ ok: true, deleted });
      }
      if (url.pathname !== "/app/now" && url.pathname !== "/app/result") {
        return json({ error: "not found" }, 404);
      }
      if (request.method !== "GET") return json({ error: "GET only" }, 405);
      if (!INTERVIEW_ID_RE.test(interviewId)) {
        return json({ error: "interview_id must be 32 hex digits" }, 400);
      }
      const session = await store.getSession(interviewId);
      if (!session?.app_setup ||
          (session.owner_id ?? LOCAL_OWNER_ID) !== auth.owner_id) {
        return json({ error: "not there yet" }, 404);
      }
      if (isExpiredAppSession(session)) {
        // Recheck inside the lock: never delete a fresh replacement
        // that landed after the read above.
        await serialized(async () => {
          const current = await store.getSession(interviewId);
          if (current && isExpiredAppSession(current) &&
              (current.owner_id ?? LOCAL_OWNER_ID) === auth.owner_id) {
            await store.deleteSession(interviewId);
          }
        });
        return json({ error: "not there yet" }, 404);
      }

      if (url.pathname === "/app/now") {
        const state = await store.getSpeakerState(interviewId);
        if (!state) return json({ error: "not there yet" }, 404);
        const result = await store.getResultBySession(interviewId);
        return json({
          interview_id: interviewId,
          seq: state.seq,
          member: state.member ?? state.current_member_id ?? null,
          question: state.question ?? "",
          age_ms: Math.max(0, Date.now() - (state.updated_at_ms ??
            Date.parse(state.updated_at) ?? Date.now())),
          over: Boolean(result?.app_result),
        });
      }
      // /app/result
      const result = await store.getResultBySession(interviewId);
      if (!result?.app_result) return json({ error: "not there yet" }, 404);
      return json(structuredClone(result.app_result));
    }

    if (url.pathname === "/state" && request.method === "GET") {
      const auth = await authContext(request, env, SCOPES.read);
      if (!auth.ok) return authFail(request, env, auth);
      const sessionId = url.searchParams.get("session_id");
      if (!sessionId || sessionId.length > 128) return json({ error: "session_id query param required" }, 400);
      const ownerSession = await store.getSession(sessionId);
      if (ownerSession && auth.owner_explicit &&
          (ownerSession.owner_id ?? LOCAL_OWNER_ID) !== auth.owner_id) {
        return json({ current_member_id: null, question: "", seq: 0, updated_at: null });
      }
      const state = await store.getSpeakerState(sessionId);
      if (!state) {
        // No speaker set yet (or unknown session): panel shows idle board.
        return json({ current_member_id: null, question: "", seq: 0, updated_at: null });
      }
      return json(state);
    }

    if (url.pathname === "/session" && request.method === "DELETE") {
      const auth = await authContext(request, env, SCOPES.delete);
      if (!auth.ok) return authFail(request, env, auth);
      const sessionId = url.searchParams.get("session_id");
      if (!sessionId || sessionId.length > 128) return json({ error: "session_id query param required" }, 400);
      // Owner check + delete atomic, same lock as every mutation.
      const deleted = await serialized(async () => {
        const ownerSession = await store.getSession(sessionId);
        const mine = !ownerSession || !auth.owner_explicit ||
          (ownerSession.owner_id ?? LOCAL_OWNER_ID) === auth.owner_id;
        return mine ? store.deleteSession(sessionId) : false;
      });
      return json({ ok: true, deleted });
    }

    return json({ error: "not found" }, 404);
  };
}

// Cloudflare Workers entry shape (not deployed; see DESIGN.md / README).
// A real Worker would construct its store from env bindings (KV/D1) here.
import { InMemoryStore } from "./store.js";
const defaultStore = new InMemoryStore();
export default {
  fetch: (request, env) => createFetchHandler(defaultStore)(request, env),
};
