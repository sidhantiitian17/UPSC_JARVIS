// Review fixes for the OAuth integration port (fake data only):
// (a) the Worker name in wrangler.toml must stay
//     "upsc-jarvis-mcp-interview" so the deployed address does not
//     change (D9) - the old integration branch renamed it to the
//     trial name;
// (b) no real personal name in wrangler.toml, package.json or
//     deploy/worker.js - write "owner" instead. The whole-tree
//     scan is fix7 in oauth-review-fixes.test.js; this pins the
//     three files the port touched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (rel) =>
  readFile(new URL(rel, import.meta.url), "utf8");

test("review fix a: wrangler.toml Worker name stays upsc-jarvis-mcp-interview", async () => {
  const toml = await read("../wrangler.toml");
  const match = toml.match(/^name\s*=\s*"([^"]+)"/m);
  assert.ok(match, "wrangler.toml has a top-level name");
  assert.equal(match[1], "upsc-jarvis-mcp-interview");
});

test("review fix b: no real personal name in wrangler.toml, package.json, deploy/worker.js", async () => {
  const forbidden = ("Pra" + "shast").toLowerCase();
  for (const rel of ["../wrangler.toml", "../package.json", "../deploy/worker.js"]) {
    const text = await read(rel);
    assert.equal(
      text.toLowerCase().includes(forbidden), false,
      `${rel} must not contain a real personal name; write "owner"`);
  }
});
