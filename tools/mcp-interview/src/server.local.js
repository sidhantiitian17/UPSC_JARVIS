// Local-only Node adapter: wraps the Workers-style fetch handler in a
// localhost HTTP server so the prototype can be exercised with curl / an MCP
// client template. Binds 127.0.0.1 only. Not for deployment.
//
// Usage:
//   node src/server.local.js                 # in-memory store, port 8787
//   PORT=9000 node src/server.local.js
//   STORE_FILE=./.local-store.json node src/server.local.js   # file store
//   MCP_TEST_TOKEN=<choose-one> node src/server.local.js      # require Bearer
//   MCP_OWNER_TOKENS='{"owner-a":"<token-a>","owner-b":"<token-b>"}'
//     one bearer token per owner; scopes no-id get_interview_setup
//   MCP_OWNER_ID=owner-a   owner label for single-token/open mode
//
// Fake data only. No credentials are read from disk or hardcoded.

import { createServer } from "node:http";
import { InMemoryStore } from "./store.js";
import { createFetchHandler, MAX_BODY_BYTES } from "./http.js";

const port = Number(process.env.PORT ?? 8787);
let store = new InMemoryStore();
if (process.env.STORE_FILE) {
  const { FileStore } = await import("./store-file.js");
  store = new FileStore(process.env.STORE_FILE);
  console.log(`Using file store: ${process.env.STORE_FILE} (fake data only)`);
}
const handler = createFetchHandler(store);
const env = {
  MCP_TEST_TOKEN: process.env.MCP_TEST_TOKEN,
  MCP_OWNER_TOKENS: process.env.MCP_OWNER_TOKENS,
  MCP_OWNER_ID: process.env.MCP_OWNER_ID,
  MCP_ALLOWED_ORIGINS: process.env.MCP_ALLOWED_ORIGINS,
};

const server = createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { // do not buffer unbounded bodies
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "request body too large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) || body.length === 0 ? undefined : body,
    });
    const response = await handler(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500, { "content-type": "application/json" });
    // Never log the error object/message: it could echo setup/DAF
    // content, and trial daf.name may be the user's real name, which
    // must never appear in logs (Claude, 2026-12-27). Generic line only.
    console.error("internal error (details withheld: may contain setup data)");
    res.end(JSON.stringify({ error: "internal" }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`MCP interview prototype (FAKE data) on http://127.0.0.1:${port}`);
  console.log(`  POST /mcp   PUT /app/setup   GET /app/now|result   DELETE /app/data   GET /health`);
  if (!env.MCP_TEST_TOKEN && !env.MCP_OWNER_TOKENS) {
    console.log("  WARNING: no MCP_TEST_TOKEN / MCP_OWNER_TOKENS set — open on localhost only. Never expose like this.");
  }
});
