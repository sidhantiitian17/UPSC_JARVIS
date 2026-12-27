// Deploy version identifier (2026-12-27 lane): one version string,
// surfaced unauthenticated on /health and in MCP initialize serverInfo,
// so "which build is live?" is answerable without the trial token.
// The pre-0.2.0 trial health had no version field at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { APP_VERSION } from "../src/version.js";
import { SERVER_INFO } from "../src/mcp.js";
import { createFetchHandler } from "../src/http.js";
import { InMemoryStore } from "../src/store.js";

test("version identifier: single source, in health + serverInfo + package", async () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(SERVER_INFO.version, APP_VERSION);
  const pkg = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.version, APP_VERSION);
  const fetchHandler = createFetchHandler(new InMemoryStore());
  const health = await (await fetchHandler(
    new Request("http://local/health"), {})).json();
  assert.deepEqual(health, {
    ok: true,
    service: "upsc-jarvis-mcp-interview-prototype",
    version: APP_VERSION,
    fake_data_only: true,
  });
});
