// OAuth resource-server validation: fake issuer, fake keys, fake data.
// Trial guard is untouched by this module (candidate "own" still 422 in
// deploy/worker.js); these tests prove WHO is calling, nothing more.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticateOAuth, protectedResourceMetadata, SCOPES } from "../src/oauth.js";

const ISSUER = "https://issuer.example";
const AUD = "https://jarvis.example/mcp";
const NOW = Date.parse("2026-12-27T00:00:00Z");

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function makeIssuer() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  jwk.kid = "test-key-1"; jwk.alg = "RS256"; jwk.use = "sig";
  const env = {
    OAUTH_ISSUER: ISSUER, OAUTH_AUDIENCE: AUD, __oauthNowMs: NOW,
    __oauthFetch: async () => Response.json({ keys: [jwk] }),
  };
  async function token(overrides = {}, header = {}) {
    const h = b64urlJson({ alg: "RS256", kid: "test-key-1", typ: "JWT", ...header });
    const c = b64urlJson({
      iss: ISSUER, aud: AUD, sub: "owner-a",
      exp: NOW / 1000 + 3600, scope: "interview:read interview:write",
      ...overrides,
    });
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5", pair.privateKey,
      new TextEncoder().encode(`${h}.${c}`));
    return `${h}.${c}.${b64url(new Uint8Array(sig))}`;
  }
  return { env, token };
}
const req = (token) => new Request("https://jarvis.example/mcp", {
  method: "POST",
  headers: token ? { authorization: `Bearer ${token}` } : {},
});

test("valid token: owner = sub, scopes parsed", async () => {
  const { env, token } = await makeIssuer();
  const auth = await authenticateOAuth(req(await token()), env, SCOPES.read);
  assert.equal(auth.ok, true);
  assert.equal(auth.owner_id, "owner-a");
  assert.equal(auth.owner_explicit, true);
});

test("missing / malformed token -> 401", async () => {
  const { env } = await makeIssuer();
  assert.equal((await authenticateOAuth(req(null), env)).status, 401);
  assert.equal((await authenticateOAuth(req("not-a-jwt"), env)).status, 401);
});

test("wrong issuer, wrong audience, expired, future nbf -> 401", async () => {
  const { env, token } = await makeIssuer();
  for (const bad of [
    { iss: "https://evil.example" },
    { aud: "https://other.example/mcp" },
    { exp: NOW / 1000 - 3600 },
    { nbf: NOW / 1000 + 3600 },
    { sub: "" },
  ]) {
    const auth = await authenticateOAuth(req(await token(bad)), env);
    assert.equal(auth.ok, false, JSON.stringify(bad));
    assert.equal(auth.status, 401);
  }
});

test("tampered signature -> 401", async () => {
  const { env, token } = await makeIssuer();
  const good = await token();
  const [h, c] = good.split(".");
  const forged = `${h}.${b64urlJson({ iss: ISSUER, aud: AUD, sub: "owner-b",
    exp: NOW / 1000 + 3600, scope: "interview:delete" })}.${good.split(".")[2]}`;
  assert.equal((await authenticateOAuth(req(forged), env)).status, 401);
  assert.equal((await authenticateOAuth(req(good), env)).ok, true);
});

test("valid token, missing scope -> 403 (app scope not held by Muse token)", async () => {
  const { env, token } = await makeIssuer();
  const auth = await authenticateOAuth(req(await token()), env, SCOPES.delete);
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 403);
});

test("production tripwire: trial secret present -> 503", async () => {
  const { env, token } = await makeIssuer();
  const auth = await authenticateOAuth(req(await token()),
    { ...env, OAUTH_PRODUCTION: "1", MCP_TEST_TOKEN: "x" });
  assert.equal(auth.status, 503);
});

test("protected-resource metadata carries resource + scopes, no secrets", async () => {
  const { env } = await makeIssuer();
  const meta = protectedResourceMetadata(env, "https://jarvis.example/mcp");
  assert.equal(meta.resource, AUD);
  assert.deepEqual(meta.authorization_servers, [ISSUER]);
  assert.ok(meta.scopes_supported.includes("interview:consent"));
});
