// OAuth-build integration: consent gate, owner-scoping, delete-all, CORS.
// Fake data only; trial guard (deploy/worker.js) untouched and still ON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFetchHandler } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";
import { CONSENT_VERSION } from "../src/consent.js";

const ENV = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a", "owner-b": "tok-b" }) };
const ID = "a".repeat(32);
function setupBody(candidate = "fake") {
  return {
    version: 1, interview_id: ID, candidate, minutes: 20,
    language: "hinglish", style: "board", topics: ["Panchayati Raj"],
    profile: [{ about: "hobbies", line: "Chess (fake)" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0 to 100", criteria: [
      { id: "facts", title: "Facts", looks_at: "Accuracy (fake)" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" } ] },
    rules: ["Ask one question at a time."],
    daf: { name: "Fake Person" },
  };
}
const call = (handler, path, { method = "GET", token = "tok-a", body, origin } = {}) =>
  handler(new Request(`https://jarvis.example${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
      ...(origin ? { origin } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), ENV);

test("consent: own refused without record, allowed after grant, withdrawal deletes all", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  let res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("own") });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "CONSENT_REQUIRED");

  res = await call(handler, "/app/consent", { method: "PUT",
    body: { version: CONSENT_VERSION } });
  assert.equal(res.status, 200);
  res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("own") });
  assert.equal(res.status, 200);

  res = await call(handler, "/app/consent", { method: "DELETE" });
  assert.equal((await res.json()).deleted, 1);
  res = await call(handler, `/app/now?interview_id=${ID}`);
  assert.equal(res.status, 404);
  res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("own") });
  assert.equal(res.status, 403); // withdrawn: refused again
});

test("owner-scoping: B cannot read, overwrite or delete A's setup by id", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  // Consent-first (audit M1) for both owners, fake label included.
  for (const token of ["tok-a", "tok-b"]) {
    assert.equal((await call(handler, "/app/consent",
      { method: "PUT", token, body: { version: CONSENT_VERSION } })).status, 200);
  }
  assert.equal((await call(handler, "/app/setup",
    { method: "PUT", body: setupBody() })).status, 200);
  // B read
  assert.equal((await call(handler, `/app/result?interview_id=${ID}`,
    { token: "tok-b" })).status, 404);
  // B overwrite attempt: 404, no mutation
  assert.equal((await call(handler, "/app/setup",
    { method: "PUT", token: "tok-b", body: setupBody() })).status, 404);
  // B delete: absent-case response, A's data survives
  const del = await call(handler, `/app/data?interview_id=${ID}`,
    { method: "DELETE", token: "tok-b" });
  assert.equal((await del.json()).deleted, false);
  assert.ok(await store.getSession(ID));
  // A delete-all removes only A's
  const all = await call(handler, "/app/data/all", { method: "DELETE" });
  assert.equal((await all.json()).deleted, 1);
  assert.equal(await store.getSession(ID), null);
});

test("CORS: preflight + echoed origin, disallowed origin 403, never *", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const env = { ...ENV, MCP_ALLOWED_ORIGINS: "https://panel.example" };
  const pre = await handler(new Request("https://jarvis.example/app/now", {
    method: "OPTIONS", headers: { origin: "https://panel.example" } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "https://panel.example");
  assert.match(pre.headers.get("access-control-allow-headers"), /Authorization/);

  const bad = await handler(new Request("https://jarvis.example/app/now", {
    method: "OPTIONS", headers: { origin: "https://evil.example" } }), env);
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("protected-resource metadata endpoint is public and secret-free", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const res = await handler(
    new Request("https://jarvis.example/.well-known/oauth-protected-resource"),
    { OAUTH_ISSUER: "https://issuer.example", OAUTH_AUDIENCE: "https://jarvis.example/mcp" });
  assert.equal(res.status, 200);
  const meta = await res.json();
  assert.equal(meta.resource, "https://jarvis.example/mcp");
  assert.deepEqual(meta.authorization_servers, ["https://issuer.example"]);
});
