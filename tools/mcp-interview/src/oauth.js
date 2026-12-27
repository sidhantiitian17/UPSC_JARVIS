// OAuth 2.0 resource-server validation (fake-data build, 2026-12-27).
//
// The Worker is a resource server ONLY: no passwords, no token issuing,
// no signing secret for user identity. When env.OAUTH_ISSUER is set, every
// /mcp and /app/* request must carry a Bearer JWT from that issuer:
// signature vs JWKS, iss exact, aud exact (canonical resource URI),
// exp/nbf with small clock skew, scope sufficient for the route/tool.
// owner_id := sub; body/args can never set it.
//
// Strictness (Dot security review of #152, 2026-12-27): header/claims
// must be JSON objects; exp/nbf/iat finite numbers when present (exp
// required); scope/scp strictly typed; typ, when present, JWT or
// at+jwt (never an ID token); token_use, when present, "access"; crit
// extensions refused. Signature is verified BEFORE any claim is
// trusted. Every malformed token is a 401, never a 500.
//
// JWKS: HTTPS only (loopback http allowed for local dev), fetch with a
// timeout and a size cap, at most 32 keys, kid unique, alg/use/kty
// must match the token alg. Cached per URL; an unknown kid triggers at
// most one refresh per cooldown window, so forged kids cannot hammer
// the issuer.
//
// Trial guard stays ON regardless: candidate "own" is still refused on
// shared endpoints (deploy/worker.js) until the owner signs off.
// This module only proves WHO is calling; it never lifts the guard.
//
// Config (env):
//   OAUTH_ISSUER        e.g. https://issuer.example (exact iss match)
//   OAUTH_AUDIENCE      canonical resource URI, e.g. https://host/mcp
//                       (REQUIRED with OAUTH_ISSUER; unset = 503, the
//                       audience check is never silently skipped)
//   OAUTH_JWKS_URL      default: OAUTH_ISSUER + "/.well-known/jwks.json"
//   OAUTH_PRODUCTION    "1" => trial-token secrets present = 503 tripwire
// Tests inject env.__oauthFetch / env.__oauthNowMs; production uses fetch.

export const SCOPES = {
  read: "interview:read",       // user's Muse: get_interview_setup
  write: "interview:write",     // user's Muse: speaker + result
  setup: "interview:setup",     // Jarvis app: PUT setup, GET now/result
  delete: "interview:delete",   // Jarvis app: DELETE data / delete-all
  consent: "interview:consent", // Jarvis app: consent record/withdraw
};

export const oauthConfigured = (env) =>
  typeof env?.OAUTH_ISSUER === "string" && env.OAUTH_ISSUER !== "";

export function protectedResourceMetadata(env, requestUrl) {
  const resource = env?.OAUTH_AUDIENCE ||
    new URL("/mcp", requestUrl).toString();
  return {
    resource,
    authorization_servers: oauthConfigured(env) ? [env.OAUTH_ISSUER] : [],
    scopes_supported: Object.values(SCOPES),
    bearer_methods_supported: ["header"],
  };
}

const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const b64urlToBytes = (s) => {
  if (typeof s !== "string" || s === "" || s.length % 4 === 1 ||
      !B64URL_RE.test(s)) {
    throw new Error("malformed base64url");
  }
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/")
    .padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
const isPlainObject = (v) =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);
const finiteNumber = (v) => typeof v === "number" && Number.isFinite(v);

const ALG = {
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", kty: "RSA" },
  ES256: { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256", kty: "EC" },
};

const JWKS_MAX_BYTES = 64 * 1024;
const JWKS_MAX_KEYS = 32;
const JWKS_CACHE_MS = 10 * 60 * 1000;
const JWKS_REFRESH_COOLDOWN_MS = 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 3000;

// JWKS cache per URL: { jwks, fetchedAtMs, lastAttemptMs, fetchFn }.
// fetchFn identity is part of the entry so tests injecting a different
// fake issuer never read another test's cached keys.
const jwksCache = new Map();
const jwksInflight = new Map();

function jwksUrl(env) {
  return env.OAUTH_JWKS_URL ||
    `${env.OAUTH_ISSUER.replace(/\/$/, "")}/.well-known/jwks.json`;
}
function jwksUrlAllowed(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol === "https:") return true;
  // Plain http only for loopback local development, never a real issuer.
  return parsed.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
}

async function fetchJwks(env, url, nowMs) {
  const doFetch = env.__oauthFetch ?? globalThis.fetch;
  const res = await doFetch(url, {
    signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error("jwks fetch failed");
  const text = await res.text();
  if (new TextEncoder().encode(text).length > JWKS_MAX_BYTES) {
    throw new Error("jwks too large");
  }
  const jwks = JSON.parse(text);
  if (!Array.isArray(jwks?.keys) || jwks.keys.length > JWKS_MAX_KEYS) {
    throw new Error("jwks malformed");
  }
  const kids = new Set();
  for (const key of jwks.keys) {
    if (!isPlainObject(key) || typeof key.kid !== "string" ||
        key.kid === "" || key.kid.length > 128 || kids.has(key.kid)) {
      throw new Error("jwks malformed: kid missing or duplicated");
    }
    kids.add(key.kid);
  }
  const entry = { jwks, fetchedAtMs: nowMs, lastAttemptMs: nowMs, fetchFn: doFetch };
  jwksCache.set(url, entry);
  return entry;
}

// Cached JWKS; force=true (unknown kid) refreshes at most once per
// cooldown window. A failed refresh keeps the previous cache entry's
// attempt stamp, so failures are bounded too.
async function getJwks(env, nowMs, force = false) {
  const url = jwksUrl(env);
  const doFetch = env.__oauthFetch ?? globalThis.fetch;
  const cached = jwksCache.get(url);
  const usable = cached && cached.fetchFn === doFetch ? cached : null;
  if (usable && !force && nowMs - usable.fetchedAtMs < JWKS_CACHE_MS) {
    return usable.jwks;
  }
  if (usable && force &&
      nowMs - usable.lastAttemptMs < JWKS_REFRESH_COOLDOWN_MS) {
    return usable.jwks; // bounded refresh: serve cache, do not fetch
  }
  if (!jwksInflight.has(url)) {
    const attempt = (async () => {
      try {
        return await fetchJwks(env, url, nowMs);
      } catch (err) {
        if (usable) {
          usable.lastAttemptMs = nowMs;
          return usable;
        }
        throw err;
      } finally {
        jwksInflight.delete(url);
      }
    })();
    jwksInflight.set(url, attempt);
  }
  return (await jwksInflight.get(url)).jwks;
}

async function verifySignature(env, header, signingInput, signature, nowMs) {
  const alg = ALG[header.alg];
  if (!alg || typeof header.kid !== "string" ||
      header.kid === "" || header.kid.length > 128) return false;
  for (const force of [false, true]) {
    const jwks = await getJwks(env, nowMs, force);
    const jwk = jwks.keys.find((k) => k.kid === header.kid);
    if (!jwk) continue; // unknown kid: one bounded refresh, then fail
    // The key itself must declare this alg/use/kty; a key minted for
    // another purpose must never verify an access token.
    if (jwk.kty !== alg.kty ||
        (jwk.alg !== undefined && jwk.alg !== header.alg) ||
        (jwk.use !== undefined && jwk.use !== "sig") ||
        (alg.kty === "EC" && jwk.crv !== "P-256")) {
      return false;
    }
    try {
      const key = await crypto.subtle.importKey(
        "jwk", jwk, alg, false, ["verify"]);
      const params = alg.name === "ECDSA"
        ? { name: "ECDSA", hash: "SHA-256" } : alg;
      return await crypto.subtle.verify(
        params, key, signature, new TextEncoder().encode(signingInput));
    } catch { return false; }
  }
  return false;
}

const unauthorized = () => ({ ok: false, status: 401, error: "unauthorized" });

// Returns { ok:true, owner_id, scopes:Set } or { ok:false, status, error }.
// status 401 = unauthenticated, 403 = authenticated but scope missing,
// 503 = production misconfiguration tripwire (trial secret present).
export async function authenticateOAuth(request, env, requiredScope) {
  if (env?.OAUTH_PRODUCTION === "1" &&
      (env.MCP_TEST_TOKEN || env.MCP_OWNER_TOKENS)) {
    return { ok: false, status: 503, error: "misconfigured" };
  }
  // Fail closed on partial config: without an audience there is no
  // audience check, so refuse (503) instead of skipping it.
  if (typeof env?.OAUTH_AUDIENCE !== "string" || env.OAUTH_AUDIENCE === "") {
    return { ok: false, status: 503, error: "misconfigured" };
  }
  if (!jwksUrlAllowed(jwksUrl(env))) {
    return { ok: false, status: 503, error: "misconfigured" };
  }
  const given = request.headers.get("authorization") ?? "";
  const token = given.startsWith("Bearer ") ? given.slice(7) : null;
  if (!token || token.length > 8192) return unauthorized();
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p === "")) return unauthorized();
  let header, claims, signature;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
    signature = b64urlToBytes(parts[2]);
  } catch { return unauthorized(); }
  if (!isPlainObject(header) || !isPlainObject(claims)) return unauthorized();
  // Header strictness: known alg, no crit extensions, access-token typ.
  if (!ALG[header.alg] || header.crit !== undefined ||
      (header.typ !== undefined &&
       !["jwt", "at+jwt"].includes(String(header.typ).toLowerCase()))) {
    return unauthorized();
  }

  const nowMs = env.__oauthNowMs ?? Date.now();
  // Verify the signature before trusting any claim.
  let valid = false;
  try {
    valid = await verifySignature(
      env, header, `${parts[0]}.${parts[1]}`, signature, nowMs);
  } catch { valid = false; }
  if (!valid) return unauthorized();

  const nowSec = Math.floor(nowMs / 1000);
  const skew = 60;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== env.OAUTH_ISSUER ||
      !aud.every((a) => typeof a === "string") ||
      !aud.includes(env.OAUTH_AUDIENCE) ||
      typeof claims.sub !== "string" || claims.sub.trim() === "" ||
      claims.sub.length > 128 ||
      !finiteNumber(claims.exp) || claims.exp < nowSec - skew ||
      (claims.nbf !== undefined &&
       (!finiteNumber(claims.nbf) || claims.nbf > nowSec + skew)) ||
      (claims.iat !== undefined && !finiteNumber(claims.iat)) ||
      (claims.token_use !== undefined && claims.token_use !== "access") ||
      (claims.scope !== undefined && typeof claims.scope !== "string") ||
      (claims.scp !== undefined &&
       (!Array.isArray(claims.scp) ||
        claims.scp.some((s) => typeof s !== "string")))) {
    return unauthorized();
  }

  const scopes = new Set([
    ...String(claims.scope ?? "").split(/\s+/).filter(Boolean),
    ...(claims.scp ?? []),
  ]);
  if (requiredScope && !scopes.has(requiredScope)) {
    return { ok: false, status: 403, error: "insufficient scope" };
  }
  return { ok: true, owner_id: claims.sub, owner_explicit: true, scopes };
}
