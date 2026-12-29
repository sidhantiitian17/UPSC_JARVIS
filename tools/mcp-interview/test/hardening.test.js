// Lane F hardening tests (2026-12-26): MCP negotiation, Origin/auth on the
// panel feed, id validation, deletion completeness, concurrency races, and
// mid-call error recovery. Fake data only, like the rest of the prototype.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { handleMcpMessage, PROTOCOL_VERSION } from "../src/mcp.js";
import { createFetchHandler } from "../src/http.js";
import { getInterviewSetup, setCurrentSpeaker, saveInterviewResult } from "../src/tools.js";

const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});
const scorecard = [{ criterion: "Knowledge & depth", marks: 40 }];

test("initialize negotiates: supported version echoed, unknown never echoed", async () => {
  const store = new InMemoryStore();
  const ok = await handleMcpMessage(store, {
    jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" },
  });
  assert.equal(ok.result.protocolVersion, "2025-03-26");
  const unknown = await handleMcpMessage(store, {
    jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "9999-01-01" },
  });
  assert.equal(unknown.result.protocolVersion, PROTOCOL_VERSION);
});

test("structuredContent omitted on 2025-03-26, present from 2025-06-18", async () => {
  const store = new InMemoryStore();
  // Success path: field absent (not null), text content still carries the JSON.
  const old = await handleMcpMessage(store, call("get_interview_setup", {}),
    { protocolVersion: "2025-03-26" });
  assert.equal(old.result.isError, false);
  assert.equal("structuredContent" in old.result, false);
  assert.match(JSON.parse(old.result.content[0].text).session_id, /^sess_/);
  for (const protocolVersion of ["2025-06-18", "2025-11-25", undefined]) {
    const res = await handleMcpMessage(store, call("get_interview_setup", {}),
      { protocolVersion });
    assert.match(res.result.structuredContent.session_id, /^sess_/, String(protocolVersion));
  }
  // ToolError path obeys the same gate.
  const toolErr = await handleMcpMessage(store,
    call("set_current_speaker", { session_id: "sess_nope", member_id: "chair", question: "Q?" }, 2),
    { protocolVersion: "2025-03-26" });
  assert.equal(toolErr.result.isError, true);
  assert.equal("structuredContent" in toolErr.result, false);
  assert.equal(JSON.parse(toolErr.result.content[0].text).error, "SESSION_NOT_FOUND");
  // Internal-error path too.
  const broken = new InMemoryStore();
  broken.getSession = async () => { throw new Error("boom"); };
  const internal = await handleMcpMessage(broken, call("get_interview_setup", {}, 3),
    { protocolVersion: "2025-03-26" });
  assert.equal(internal.result.isError, true);
  assert.equal("structuredContent" in internal.result, false);
  assert.equal(JSON.parse(internal.result.content[0].text).error, "INTERNAL_RETRYABLE");
});

test("HTTP: MCP-Protocol-Version 2025-03-26 omits structuredContent", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const post = (proto) => handler(new Request("http://local/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", "mcp-protocol-version": proto },
    body: JSON.stringify(call("get_interview_setup", {})),
  }), {});
  const old = await (await post("2025-03-26")).json();
  assert.equal("structuredContent" in old.result, false);
  assert.match(JSON.parse(old.result.content[0].text).session_id, /^sess_/);
  const current = await (await post("2025-06-18")).json();
  assert.match(current.result.structuredContent.session_id, /^sess_/);
});

test("id null is invalid; notification tools/call is never executed", async () => {
  const store = new InMemoryStore();
  const bad = await handleMcpMessage(store, { jsonrpc: "2.0", id: null, method: "ping" });
  assert.equal(bad.error.code, -32600);
  const notif = await handleMcpMessage(store, {
    jsonrpc: "2.0", method: "tools/call",
    params: { name: "get_interview_setup", arguments: { session_id: "sess_notif" } },
  });
  assert.equal(notif, null);
  assert.equal(await store.getSession("sess_notif"), null); // not executed
});

test("internal store failure is a sanitized retryable tool error, not a leak", async () => {
  const broken = new InMemoryStore();
  broken.getSession = async () => { throw new Error("secret path /home/x/db exploded"); };
  const res = await handleMcpMessage(broken, call("get_interview_setup", {}));
  assert.equal(res.result.isError, true);
  assert.equal(res.result.structuredContent.error, "INTERNAL_RETRYABLE");
  assert.doesNotMatch(JSON.stringify(res), /secret path/);
});

test("dangerous / oversized ids and fields are rejected", async () => {
  const store = new InMemoryStore();
  for (const session_id of ["__proto__", "constructor", "has space", "x".repeat(200)]) {
    await assert.rejects(getInterviewSetup(store, { session_id }), (e) => e.code === "INVALID_ARGUMENT");
  }
  const { session_id } = await getInterviewSetup(store);
  await assert.rejects(
    setCurrentSpeaker(store, { session_id, member_id: "chair", question: "q".repeat(2001) }),
    (e) => e.code === "INVALID_ARGUMENT",
  );
  await assert.rejects(
    saveInterviewResult(store, {
      session_id, scorecard, transcript_summary: "x".repeat(20001), idempotency_key: "k-len",
    }),
    (e) => e.code === "INVALID_ARGUMENT",
  );
});

test("second save under a fresh key is rejected; retry with mangled payload dedupes", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  const first = await saveInterviewResult(store, {
    session_id, scorecard, transcript_summary: "fake", idempotency_key: "k-a",
  });
  await assert.rejects(
    saveInterviewResult(store, {
      session_id, scorecard, transcript_summary: "fake2", idempotency_key: "k-b",
    }),
    (e) => e.code === "RESULT_ALREADY_SAVED",
  );
  // Recovery: same key, payload lost/mangled in the retry -> original result.
  const retry = await saveInterviewResult(store, { session_id, idempotency_key: "k-a" });
  assert.equal(retry.result_id, first.result_id);
  assert.equal(retry.deduplicated, true);
});

test("deleteSession purges orphaned results reachable by idempotency key", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  // Simulate a pre-hardening double-save directly at the store layer.
  await store.putResult({ result_id: "res_1", session_id, idempotency_key: "old-1" });
  await store.putResult({ result_id: "res_2", session_id, idempotency_key: "old-2" });
  assert.equal(await store.deleteSession(session_id), true);
  assert.equal(await store.getResultByIdempotencyKey("old-1"), null);
  assert.equal(await store.getResultByIdempotencyKey("old-2"), null);
});

test("concurrent speaker calls get unique seqs; concurrent saves dedupe to one", async () => {
  const store = new InMemoryStore();
  const { session_id } = await getInterviewSetup(store);
  const speakers = await Promise.all([1, 2, 3, 4, 5].map((n) =>
    setCurrentSpeaker(store, { session_id, member_id: "chair", question: `Q${n}?` })));
  assert.deepEqual(speakers.map((r) => r.seq).sort(), [1, 2, 3, 4, 5]);
  const saves = await Promise.all([1, 2, 3].map(() =>
    saveInterviewResult(store, {
      session_id, scorecard, transcript_summary: "fake", idempotency_key: "k-race",
    })));
  assert.equal(new Set(saves.map((r) => r.result_id)).size, 1);
  assert.equal(saves.filter((r) => !r.deduplicated).length, 1);
});

test("HTTP: foreign Origin is 403, loopback Origin and no Origin pass", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const post = (headers) => handler(new Request("http://127.0.0.1:8787/mcp", {
    method: "POST", headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(call("get_interview_setup", {})),
  }), {});
  assert.equal((await post({ origin: "https://evil.example" })).status, 403);
  assert.equal((await post({ origin: "http://localhost:3000" })).status, 200);
  assert.equal((await post({})).status, 200);
});

test("HTTP: /state requires the token when one is set; no-store on responses", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const env = { MCP_TEST_TOKEN: "test-token" };
  assert.equal((await handler(new Request("http://local/state?session_id=sess_x"), env)).status, 401);
  const ok = await handler(new Request("http://local/state?session_id=sess_x", {
    headers: { authorization: "Bearer test-token" },
  }), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
});

test("HTTP: bad protocol-version header 400, wrong content-type 415, oversized 413", async () => {
  const handler = createFetchHandler(new InMemoryStore());
  const post = (headers) => handler(new Request("http://local/mcp", {
    method: "POST", headers, body: JSON.stringify(call("get_interview_setup", {})),
  }), {});
  assert.equal((await post({ "content-type": "application/json", "mcp-protocol-version": "1999-01-01" })).status, 400);
  assert.equal((await post({ "content-type": "text/plain" })).status, 415);
  assert.equal((await post({ "content-type": "application/json", "content-length": "999999" })).status, 413);
});
