// OAuth 2.0 resource-server validation (fake-data build, 2026-12-27).
//
// The Worker is a resource server ONLY: no passwords, no token issuing,
// no signing secret for user identity. When env.OAUTH_ISSUER is set, every
// /mcp and /app/* request must carry a Bearer JWT from that issuer:
// signature vs JWKS, iss exact, aud exact (canonical resource URI),
// exp/nbf with small clock skew, scope sufficient for the route/tool.
// owner_id := sub; body/args can never set it.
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

const b64urlToBytes = (s) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/")
    .padEnd(Math.ceil(s.length / 4) * 4, "=");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

const ALG = {
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  ES256: { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" },
};

// JWKS cache per issuer URL; refreshed once on unknown kid.
const jwksCache = new Map();
async function fetchJwks(env, force = false) {
  const url = env.OAUTH_JWKS_URL ||
    `${env.OAUTH_ISSUER.replace(/\/$/, "")}/.well-known/jwks.json`;
  const injected = typeof env.__oauthFetch === "function";
  if (!force && !injected && jwksCache.has(url)) return jwksCache.get(url);
  const doFetch = env.__oauthFetch ?? globalThis.fetch;
  const res = await doFetch(url);
  if (!res.ok) throw new Error("jwks fetch failed");
  const jwks = await res.json();
  if (!Array.isArray(jwks?.keys)) throw new Error("jwks malformed");
  if (!injected) jwksCache.set(url, jwks);
  return jwks;
}

async function verifySignature(env, header, signingInput, signature) {
  const alg = ALG[header.alg];
  if (!alg || typeof header.kid !== "string") return false;
  for (const force of [false, true]) {
    const jwks = await fetchJwks(env, force);
    const jwk = jwks.keys.find((k) => k.kid === header.kid);
    if (!jwk) continue; // unknown kid: refresh once, then fail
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
  const given = request.headers.get("authorization") ?? "";
  const token = given.startsWith("Bearer ") ? given.slice(7) : null;
  if (!token) return { ok: false, status: 401, error: "unauthorized" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, status: 401, error: "unauthorized" };
  let header, claims;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
  } catch { return { ok: false, status: 401, error: "unauthorized" }; }

  const nowSec = Math.floor((env.__oauthNowMs ?? Date.now()) / 1000);
  const skew = 60;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const expectedAud = env.OAUTH_AUDIENCE;
  if (claims.iss !== env.OAUTH_ISSUER ||
      !aud.includes(expectedAud) ||
      typeof claims.sub !== "string" || claims.sub.trim() === "" ||
      claims.sub.length > 128 ||
      typeof claims.exp !== "number" || claims.exp < nowSec - skew ||
      (typeof claims.nbf === "number" && claims.nbf > nowSec + skew)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  let valid = false;
  try {
    valid = await verifySignature(
      env, header, `${parts[0]}.${parts[1]}`, b64urlToBytes(parts[2]));
  } catch { valid = false; }
  if (!valid) return { ok: false, status: 401, error: "unauthorized" };

  const scopes = new Set(
    String(claims.scope ?? "").split(/\s+/).filter(Boolean));
  if (requiredScope && !scopes.has(requiredScope)) {
    return { ok: false, status: 403, error: "insufficient scope" };
  }
  return { ok: true, owner_id: claims.sub, owner_explicit: true, scopes };
}
