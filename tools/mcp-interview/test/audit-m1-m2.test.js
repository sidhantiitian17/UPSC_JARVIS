// Audit 2026-12-29 lane A regressions (fake data only, trial guard ON).
// M1: consent gate must key on personal field-group PRESENCE, not the
//     candidate label — a DAF-bearing setup labelled "fake" (or with no
//     label) must be refused without consent, exactly like "own". The
//     invented-trial flow still works consent-first: grant consent
//     covering the groups present, then PUT the fake setup. A setup
//     carrying no personal field groups needs no consent; the "own"
//     label can only ADD the gate, never remove it.
// M2: body caps must hold for streamed bodies with no content-length
//     header, on every body-reading route (/mcp, PUT /app/consent,
//     PUT /app/setup), enforced while streaming (bounded memory,
//     stream cancelled on overflow), before JSON parse/validation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFetchHandler, MAX_BODY_BYTES } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";
import { CONSENT_VERSION } from "../src/consent.js";
import { APP_MAX_BYTES } from "../src/app-contract.js";

const ENV = { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "tok-a" }) };
const ID = "b".repeat(32);

function setupBody(candidate = "fake", extra = {}) {
  return {
    version: 1, interview_id: ID,
    ...(candidate === null ? {} : { candidate }),
    minutes: 20, language: "hinglish", style: "board",
    topics: ["Panchayati Raj (fake)"],
    profile: [{ about: "hobbies", line: "Chess (fake)" }],
    board: [{ member: "chair", plate: "Chairperson", voice: "male" }],
    rubric: { scale: "0 to 100", criteria: [
      { id: "facts", title: "Facts", looks_at: "Accuracy (fake)" },
      { id: "balance", title: "Balance", looks_at: "Both sides" },
      { id: "ethics", title: "Ethics", looks_at: "Values" },
      { id: "structure", title: "Structure", looks_at: "Organisation" } ] },
    rules: ["Ask one question at a time."],
    daf: { name: "Fake Person" },
    ...extra,
  };
}
const call = (handler, path, { method = "GET", body } = {}) =>
  handler(new Request(`https://jarvis.example${path}`, {
    method,
    headers: { authorization: "Bearer tok-a",
      ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), ENV);
const grantConsent = (handler, scope) =>
  call(handler, "/app/consent", { method: "PUT",
    body: { version: CONSENT_VERSION, ...(scope ? { scope_of_fields: scope } : {}) } });

// Streamed request: no content-length header, body arrives in chunks.
function streamed(handler, path, text, { method = "POST", chunk = 64 * 1024 } = {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunk));
      offset += chunk;
    },
  });
  const request = new Request(`https://jarvis.example${path}`, {
    method, duplex: "half",
    headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
    body: stream,
  });
  assert.equal(request.headers.get("content-length"), null);
  return handler(request, ENV);
}

// ---- M1: consent gate on field presence, not label ----

test("M1: DAF-bearing setup labelled fake, no consent -> 403, nothing stored", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  const res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("fake") });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "CONSENT_REQUIRED");
  assert.equal(await store.getSession(ID), null);
});

test("M1: DAF-bearing setup with no candidate label, no consent -> 403", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  const res = await call(handler, "/app/setup", { method: "PUT", body: setupBody(null) });
  assert.equal(res.status, 403);
  assert.equal(await store.getSession(ID), null);
});

test("M1: fake label + consent scope narrower than groups present -> 403 CONSENT_SCOPE", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  assert.equal((await grantConsent(handler, ["daf"])).status, 200);
  const res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("fake") });
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /CONSENT_SCOPE.*profile/);
});

test("M1: invented-trial flow still works consent-first (fake + full consent -> 200)", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  assert.equal((await grantConsent(handler)).status, 200);
  const res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("fake") });
  assert.equal(res.status, 200);
  assert.ok(await store.getSession(ID));
});

test("M1: setup with no personal field groups needs no consent", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const bare = setupBody("fake", { topics: [], profile: [] });
  delete bare.daf;
  const res = await call(handler, "/app/setup", { method: "PUT", body: bare });
  assert.equal(res.status, 200);
});

test("M1: own label still gated even with no personal groups (label only adds)", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const bare = setupBody("own", { topics: [], profile: [] });
  delete bare.daf;
  const res = await call(handler, "/app/setup", { method: "PUT", body: bare });
  assert.equal(res.status, 403);
});

test("M1: withdrawn consent refuses a fake-labelled DAF setup again", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  assert.equal((await grantConsent(handler)).status, 200);
  assert.equal((await call(handler, "/app/setup",
    { method: "PUT", body: setupBody("fake") })).status, 200);
  assert.equal((await call(handler, "/app/consent", { method: "DELETE" })).status, 200);
  const res = await call(handler, "/app/setup", { method: "PUT", body: setupBody("fake") });
  assert.equal(res.status, 403);
});

// ---- M2: streaming body caps on every body-reading route ----

test("M2: /mcp streamed body over cap without content-length -> 413", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping",
    params: { pad: "x".repeat(614 * 1024) } });
  const res = await streamed(handler, "/mcp", big);
  assert.equal(res.status, 413);
});

test("M2: /mcp streamed body under cap still processed", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const res = await streamed(handler, "/mcp",
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }));
  assert.equal(res.status, 200);
});

test("M2: consent PUT streamed body over cap -> 413 before validation", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const big = JSON.stringify({ version: CONSENT_VERSION, pad: "x".repeat(600 * 1024) });
  const res = await streamed(handler, "/app/consent", big, { method: "PUT" });
  assert.equal(res.status, 413);
});

test("M2: consent PUT at exactly the cap passes the size gate, cap+1 -> 413", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const base = JSON.stringify({ version: CONSENT_VERSION });
  const atCap = base + " ".repeat(MAX_BODY_BYTES - base.length);
  assert.equal((await streamed(handler, "/app/consent", atCap, { method: "PUT" })).status, 200);
  const overCap = atCap + " ";
  assert.equal((await streamed(handler, "/app/consent", overCap, { method: "PUT" })).status, 413);
});

test("M2: setup PUT streamed body over APP_MAX_BYTES -> 413, nothing stored", async () => {
  const store = new InMemoryStore();
  const handler = createFetchHandler(store);
  assert.equal((await grantConsent(handler)).status, 200);
  const big = JSON.stringify(setupBody("fake",
    { rules: ["x".repeat(APP_MAX_BYTES)] }));
  const res = await streamed(handler, "/app/setup", big, { method: "PUT" });
  assert.equal(res.status, 413);
  assert.equal(await store.getSession(ID), null);
});

test("M2: overflow cancels the stream instead of buffering it all", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  let cancelled = false;
  let produced = 0;
  const stream = new ReadableStream({
    pull(controller) {
      // Bounded at 8 MiB so a pre-fix unbounded reader fails this test
      // (400/cancelled=false) instead of exhausting memory.
      if (produced >= 8 * 1024 * 1024) return controller.close();
      produced += 64 * 1024;
      controller.enqueue(new Uint8Array(64 * 1024).fill(120)); // 'x'
    },
    cancel() { cancelled = true; },
  });
  const request = new Request("https://jarvis.example/mcp", {
    method: "POST", duplex: "half",
    headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
    body: stream,
  });
  const res = await handler(request, ENV);
  assert.equal(res.status, 413);
  assert.equal(cancelled, true);
  // Bounded: stopped near the cap, did not drain an endless body.
  assert.ok(produced <= MAX_BODY_BYTES + 4 * 64 * 1024, `produced ${produced}`);
});
