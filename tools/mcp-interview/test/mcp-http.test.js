import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryStore } from "../src/store.js";
import { FileStore } from "../src/store-file.js";
import { handleMcpMessage } from "../src/mcp.js";
import { createFetchHandler } from "../src/http.js";

const call = (name, args, id = 1) => ({
  jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
});

test("MCP initialize + tools/list exposes exactly the three tools with schemas", async () => {
  const store = new InMemoryStore();
  const init = await handleMcpMessage(store, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(init.result.serverInfo.name, "upsc-jarvis-mcp-interview-prototype");
  assert.ok(init.result.protocolVersion);
  const list = await handleMcpMessage(store, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ["get_interview_setup", "set_current_speaker", "save_interview_result"],
  );
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.ok(tool.description.length > 20);
  }
  assert.equal(
    await handleMcpMessage(store, { jsonrpc: "2.0", method: "notifications/initialized" }),
    null,
  );
});

test("MCP tools/call round-trip: setup -> speaker -> save", async () => {
  const store = new InMemoryStore();
  const setup = await handleMcpMessage(store, call("get_interview_setup", {}));
  assert.equal(setup.result.isError, false);
  const session_id = setup.result.structuredContent.session_id;
  const speaker = await handleMcpMessage(store, call("set_current_speaker", {
    session_id, member: "member-3", question: "Aapke optional subject par prashn hai.",
  }, 2));
  assert.equal(speaker.result.structuredContent.ok, true);
  const save = await handleMcpMessage(store, call("save_interview_result", {
    session_id,
    scorecard: [{ criterion: "Knowledge & depth", marks: 40 }],
    transcript_summary: "Fake.",
    idempotency_key: "rt-1",
  }, 3));
  assert.match(save.result.structuredContent.result_id, /^res_/);
});

test("MCP tool validation error is isError result, unknown tool/method is JSON-RPC error", async () => {
  const store = new InMemoryStore();
  const setup = await handleMcpMessage(store, call("get_interview_setup", {}));
  const session_id = setup.result.structuredContent.session_id;
  const bad = await handleMcpMessage(store, call("set_current_speaker", {
    session_id, member_id: "ghost", question: "Q?",
  }, 2));
  assert.equal(bad.result.isError, true);
  assert.equal(bad.result.structuredContent.error, "UNKNOWN_MEMBER");
  const unknownTool = await handleMcpMessage(store, call("delete_everything", {}, 3));
  assert.equal(unknownTool.error.code, -32602);
  const unknownMethod = await handleMcpMessage(store, { jsonrpc: "2.0", id: 4, method: "nope" });
  assert.equal(unknownMethod.error.code, -32601);
});

test("HTTP handler: /health, /mcp, /state panel feed, DELETE /session, 404/405", async () => {
  const store = new InMemoryStore();
  const fetchHandler = createFetchHandler(store);
  const req = (path, init) => fetchHandler(new Request(`http://local${path}`, init), {});

  assert.equal((await req("/health")).status, 200);
  assert.equal((await req("/nope")).status, 404);
  assert.equal((await req("/mcp")).status, 405);

  const setupRes = await req("/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(call("get_interview_setup", {})),
  });
  const session_id = (await setupRes.json()).result.structuredContent.session_id;

  // Panel feed before any question: idle board, not an error.
  let state = await (await req(`/state?session_id=${session_id}`)).json();
  assert.deepEqual(state, { current_member_id: null, question: "", seq: 0, updated_at: null });

  await req("/mcp", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(call("set_current_speaker", {
      session_id, member_id: "member-4", question: "Ethics mein dilemma aaye toh?",
    }, 2)),
  });
  state = await (await req(`/state?session_id=${session_id}`)).json();
  assert.equal(state.current_member_id, "member-4");
  assert.equal(state.seq, 1);

  const del = await (await req(`/session?session_id=${session_id}`, { method: "DELETE" })).json();
  assert.deepEqual(del, { ok: true, deleted: true });
  state = await (await req(`/state?session_id=${session_id}`)).json();
  assert.equal(state.current_member_id, null);
});

test("HTTP handler: test-token gate when MCP_TEST_TOKEN set; bad JSON is parse error", async () => {
  const fetchHandler = createFetchHandler(new InMemoryStore());
  const env = { MCP_TEST_TOKEN: "test-only-token" };
  const noAuth = await fetchHandler(new Request("http://local/mcp", {
    method: "POST", body: JSON.stringify(call("get_interview_setup", {})),
  }), env);
  assert.equal(noAuth.status, 401);
  const withAuth = await fetchHandler(new Request("http://local/mcp", {
    method: "POST",
    headers: { authorization: "Bearer test-only-token", "content-type": "application/json" },
    body: JSON.stringify(call("get_interview_setup", {})),
  }), env);
  assert.equal(withAuth.status, 200);
  const badJson = await fetchHandler(new Request("http://local/mcp", {
    method: "POST", headers: { authorization: "Bearer test-only-token", "content-type": "application/json" }, body: "{nope",
  }), env);
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error.code, -32700);
});

test("FileStore persists across instances (local restart round-trip)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-proto-"));
  const path = join(dir, "store.json");
  const a = new FileStore(path);
  const setup = await handleMcpMessage(a, call("get_interview_setup", { session_id: "sess_file" }));
  assert.equal(setup.result.isError, false);
  const b = new FileStore(path); // fresh instance, same file = simulated restart
  const session = await b.getSession("sess_file");
  assert.equal(session.session_id, "sess_file");
  assert.match(session.setup_snapshot.candidate.daf_summary, /FAKE/);
});
