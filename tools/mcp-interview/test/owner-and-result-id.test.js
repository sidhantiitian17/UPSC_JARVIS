// Claude 2026-12-26 constraints:
//  (1) save_interview_result must include the setup's interview_id —
//      missing or mismatched is rejected, never filled in from session_id.
//  (2) get_interview_setup with no id picks the latest WAITING setup only
//      among the same owner's setups (owner from the auth context; the
//      prototype models owners as one bearer token per owner).
// Invented data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryStore } from "../src/store.js";
import { createFetchHandler } from "../src/http.js";
import { handleMcpMessage } from "../src/mcp.js";
import { TOOL_DEFINITIONS } from "../src/tools.js";
import { CONSENT_VERSION, CONSENT_FIELD_GROUPS } from "../src/consent.js";

const ID_A1 = "1".repeat(32);
const ID_A2 = "2".repeat(32);
const ID_B1 = "3".repeat(32);

const fakeSetup = (interview_id, topic) => ({
  version: 1,
  interview_id,
  language: "hinglish",
  style: "board",
  minutes: 20,
  topics: [topic],
  profile: [{ about: "hobbies", line: "Chess (fake)" }],
  board: [
    { member: "chair", plate: "Chairperson", voice: "male" },
    { member: "w1", plate: "Member 1", voice: "female" },
  ],
  rubric: {
    scale: "0 to 100",
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, title: id, looks_at: "Fake rubric",
    })),
  },
  rules: ["Ask one question at a time."],
});
const fakeResult = (interview_id, overrides = {}) => ({
  interview_id,
  transcript: [{ member: "chair", question: "Q?", answer: "Fake answer." }],
  scorecard: {
    criteria: ["facts", "balance", "ethics", "structure"].map((id) => ({
      id, score: 50, comment: "Fake.",
    })),
    summary: "Fake summary.",
  },
  ...overrides,
});
const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});

function harness(env = {}) {
  const store = new InMemoryStore();
  // Consent-first (audit M1): personal field groups need a consent
  // record whatever the candidate label says; these tests exercise
  // other behaviour, so owners start consented (gate itself is
  // covered in test/audit-m1-m2.test.js).
  for (const owner of ["owner-a", "owner-b", "owner-c", "test-token-owner"]) {
    store.putConsent(owner, { version: CONSENT_VERSION,
      scope_of_fields: [...CONSENT_FIELD_GROUPS] });
  }
  const fetchHandler = createFetchHandler(store);
  const req = (path, init) => fetchHandler(new Request(`http://local${path}`, init), env);
  const auth = (token) => (token ? { authorization: `Bearer ${token}` } : {});
  const putSetup = (body, token) => req("/app/setup", {
    method: "PUT",
    headers: { "content-type": "application/json", ...auth(token) },
    body: JSON.stringify(body),
  });
  const mcp = async (name, args, token) => {
    const res = await req("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", ...auth(token) },
      body: JSON.stringify(call(name, args)),
    });
    return { status: res.status, body: res.status === 200 ? await res.json() : null };
  };
  return { store, req, putSetup, mcp };
}
const OWNER_ENV = {
  MCP_OWNER_TOKENS: JSON.stringify({
    "owner-a": "fake-token-a",
    "owner-b": "fake-token-b",
    "owner-c": "fake-token-c",
  }),
};

test("save_interview_result: missing interview_id is rejected, correct id then saves", async () => {
  const { store, putSetup } = harness();
  await putSetup(fakeSetup(ID_A1, "A1"));

  // session_id alone must not be enough, even though it names the session.
  const { interview_id: _omit, ...noId } = fakeResult(ID_A1);
  const missing = await handleMcpMessage(store,
    call("save_interview_result", { session_id: ID_A1, ...noId }));
  assert.equal(missing.result.isError, true);
  assert.equal(missing.result.structuredContent.error, "INVALID_ARGUMENT");
  assert.match(missing.result.structuredContent.message, /must include interview_id/);
  assert.equal(await store.getResultBySession(ID_A1), null); // nothing saved

  // Neither id at all is likewise rejected.
  const neither = await handleMcpMessage(store,
    call("save_interview_result", noId, 2));
  assert.equal(neither.result.isError, true);
  assert.equal(await store.getResultBySession(ID_A1), null);

  // The advertised schema requires it too, so clients fail before calling.
  const saveTool = TOOL_DEFINITIONS.find((t) => t.name === "save_interview_result");
  assert.ok(saveTool.inputSchema.required.includes("interview_id"));

  // With the setup's interview_id the same payload saves.
  const ok = await handleMcpMessage(store,
    call("save_interview_result", fakeResult(ID_A1), 3));
  assert.equal(ok.result.isError, false);
  assert.equal((await store.getResultBySession(ID_A1)).app_result.interview_id, ID_A1);
});

test("save_interview_result: mismatched interview_id is rejected and saves nothing", async () => {
  // Two owners: since #130 a second setup from the SAME owner deletes
  // the first, so A and B setups must belong to different owners here.
  const { store, putSetup } = harness(OWNER_ENV);
  await putSetup(fakeSetup(ID_A1, "A1"), "fake-token-a");
  await putSetup(fakeSetup(ID_B1, "B1"), "fake-token-b");

  // session_id names A, interview_id names B: refuse rather than guess.
  const crossed = await handleMcpMessage(store, call("save_interview_result",
    { session_id: ID_A1, ...fakeResult(ID_B1) }));
  assert.equal(crossed.result.isError, true);
  assert.equal(crossed.result.structuredContent.error, "INTERVIEW_ID_MISMATCH");
  assert.equal(await store.getResultBySession(ID_A1), null);
  assert.equal(await store.getResultBySession(ID_B1), null);

  // interview_id that is not the stored setup's id (setup replaced/tampered
  // under the same session key) is refused against the setup itself.
  const session = await store.getSession(ID_A1);
  session.app_setup = { ...session.app_setup, interview_id: ID_A2 };
  const againstSetup = await handleMcpMessage(store,
    call("save_interview_result", fakeResult(ID_A1), 2));
  assert.equal(againstSetup.result.structuredContent.error, "INTERVIEW_ID_MISMATCH");
  assert.equal(await store.getResultBySession(ID_A1), null);
  session.app_setup = { ...session.app_setup, interview_id: ID_A1 };

  // Non-contract-format interview_id is rejected, not treated as an alias.
  const malformed = await handleMcpMessage(store, call("save_interview_result",
    fakeResult("not-the-setup-id"), 3));
  assert.equal(malformed.result.isError, true);

  // Correct id still saves after the rejected attempts.
  const ok = await handleMcpMessage(store,
    call("save_interview_result", fakeResult(ID_A1), 4));
  assert.equal(ok.result.isError, false);
});

test("get_interview_setup no-id: latest waiting setup of the same owner only", async () => {
  const { store, putSetup, mcp } = harness(OWNER_ENV);
  // Interleaved owners; B's setup is not the latest overall, A's second is.
  assert.equal((await putSetup(fakeSetup(ID_A1, "A-first"), "fake-token-a")).status, 200);
  assert.equal((await putSetup(fakeSetup(ID_B1, "B-only"), "fake-token-b")).status, 200);
  assert.equal((await putSetup(fakeSetup(ID_A2, "A-latest"), "fake-token-a")).status, 200);

  // Owner is stamped from the PUT credential, not the setup body.
  assert.equal((await store.getSession(ID_A2)).owner_id, "owner-a");
  assert.equal((await store.getSession(ID_B1)).owner_id, "owner-b");
  assert.equal("owner_id" in (await store.getSession(ID_A2)).app_setup, false);

  const forA = await mcp("get_interview_setup", {}, "fake-token-a");
  assert.equal(forA.body.result.structuredContent.interview_id, ID_A2);
  const forB = await mcp("get_interview_setup", {}, "fake-token-b");
  assert.equal(forB.body.result.structuredContent.interview_id, ID_B1);

  // Owner cannot be spoofed through tool arguments.
  const spoof = await mcp("get_interview_setup", { owner_id: "owner-a" }, "fake-token-b");
  assert.equal(spoof.body.result.structuredContent.interview_id, ID_B1);

  // An owner with nothing waiting gets an error, never another owner's
  // setup and never an invented fake one; nothing leaks about A/B.
  const forC = await mcp("get_interview_setup", {}, "fake-token-c");
  assert.equal(forC.body.result.isError, true);
  assert.equal(forC.body.result.structuredContent.error, "SETUP_NOT_FOUND");
  assert.doesNotMatch(JSON.stringify(forC.body), new RegExp(`${ID_A2}|${ID_B1}`));

  // Wrong/absent credential is 401 before any lookup.
  assert.equal((await mcp("get_interview_setup", {}, "fake-token-nope")).status, 401);
  assert.equal((await mcp("get_interview_setup", {})).status, 401);
  assert.equal((await putSetup(fakeSetup(ID_A1, "x"), "fake-token-nope")).status, 401);
});

test("get_interview_setup no-id: completed setup is not waiting; old same-owner setup is gone (#130)", async () => {
  const { store, putSetup, mcp } = harness(OWNER_ENV);
  await putSetup(fakeSetup(ID_A1, "A-first"), "fake-token-a");
  await putSetup(fakeSetup(ID_B1, "B-only"), "fake-token-b");
  await putSetup(fakeSetup(ID_A2, "A-latest"), "fake-token-a");
  // #130: A's new setup deleted A's earlier one (it may carry a real
  // daf.name) - there is no earlier waiting setup to fall back to.
  assert.equal(await store.getSession(ID_A1), null);

  // Finish A's latest: A has nothing waiting, B is unaffected.
  const saved = await mcp("save_interview_result", fakeResult(ID_A2), "fake-token-a");
  assert.equal(saved.body.result.isError, false);
  const none = await mcp("get_interview_setup", {}, "fake-token-a");
  assert.equal(none.body.result.structuredContent.error, "SETUP_NOT_FOUND");
  const forB = await mcp("get_interview_setup", {}, "fake-token-b");
  assert.equal(forB.body.result.structuredContent.interview_id, ID_B1);
});

test("owner model: single test token is one owner; bad owner config fails closed", async () => {
  const { store, putSetup, mcp } = harness({ MCP_TEST_TOKEN: "fake-single-token" });
  assert.equal((await putSetup(fakeSetup(ID_A1, "A1"), "fake-single-token")).status, 200);
  assert.equal((await store.getSession(ID_A1)).owner_id, "test-token-owner");
  const got = await mcp("get_interview_setup", {}, "fake-single-token");
  assert.equal(got.body.result.structuredContent.interview_id, ID_A1);
  assert.equal((await mcp("get_interview_setup", {})).status, 401);

  // Direct (non-HTTP) callers pass the same auth context explicitly; a
  // different explicit owner does not pick up the test-token owner's setup.
  const direct = await handleMcpMessage(store, call("get_interview_setup", {}),
    { authContext: { owner_id: "test-token-owner" } });
  assert.equal(direct.result.structuredContent.interview_id, ID_A1);
  const other = await handleMcpMessage(store, call("get_interview_setup", {}, 2),
    { authContext: { owner_id: "someone-else" } });
  assert.equal(other.result.structuredContent.error, "SETUP_NOT_FOUND");

  // Malformed MCP_OWNER_TOKENS, and a token shared by two owners, both
  // fail closed (401) instead of falling back to open mode.
  for (const env of [
    { MCP_OWNER_TOKENS: "{not json" },
    { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "same", "owner-b": "same" }) },
    { MCP_OWNER_TOKENS: JSON.stringify({ "owner-a": "" }) },
  ]) {
    const h = harness(env);
    assert.equal((await h.mcp("get_interview_setup", {}, "same")).status, 401);
    assert.equal((await h.putSetup(fakeSetup(ID_A1, "x"), "same")).status, 401);
  }
});

test("owner model: open localhost flow keeps legacy fallback, scoped to local owner", async () => {
  const { store, putSetup, mcp } = harness(); // no auth configured
  await putSetup(fakeSetup(ID_A1, "local setup"));
  assert.equal((await store.getSession(ID_A1)).owner_id, "local");

  // No-id over open HTTP and direct no-context calls both see the local setup.
  const got = await mcp("get_interview_setup", {});
  assert.equal(got.body.result.structuredContent.interview_id, ID_A1);
  const direct = await handleMcpMessage(store, call("get_interview_setup", {}));
  assert.equal(direct.result.structuredContent.interview_id, ID_A1);

  // A pre-owner-scoping stored session (no owner_id) counts as local only:
  // the local flow still sees it, a named owner still does not.
  delete (await store.getSession(ID_A1)).owner_id;
  const legacy = await handleMcpMessage(store, call("get_interview_setup", {}, 3));
  assert.equal(legacy.result.structuredContent.interview_id, ID_A1);
  const named = await handleMcpMessage(store, call("get_interview_setup", {}, 2),
    { authContext: { owner_id: "owner-a" } });
  assert.equal(named.result.structuredContent.error, "SETUP_NOT_FOUND");
});
