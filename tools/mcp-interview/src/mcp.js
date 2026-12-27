// Minimal MCP JSON-RPC 2.0 dispatcher (Streamable-HTTP style, single POST).
// Workers-safe: no Node APIs. Supports initialize, ping, tools/list,
// tools/call, and notifications (no response). This is a prototype skeleton,
// not a full MCP SDK — before any real deployment, re-check against the
// current MCP spec / Muse custom-connector requirements (see DESIGN.md).

import { TOOL_DEFINITIONS, TOOL_HANDLERS, ToolError } from "./tools.js";
import { SILENT_VOICE_SUMMARY } from "./app-contract.js";
import { APP_VERSION } from "./version.js";

// structuredContent arrived in 2025-06-18, so tool results omit it when the
// negotiated protocol is older (2025-03-26) — the text content always carries
// the same JSON, so older clients lose nothing. Never echo an arbitrary
// client version back: negotiation means answering with a version we actually
// implement, and the client disconnects if it cannot speak it. (2026-07-28
// removes initialize entirely in favour of server/discover — not implemented
// here; see lane-F review.)
export const PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2025-11-25"];
export const STRUCTURED_CONTENT_SINCE = "2025-06-18";
// Protocol versions are YYYY-MM-DD, so string order is chronological order.
// No version supplied = our advertised default, which supports the field.
export const supportsStructuredContent = (protocolVersion) =>
  !protocolVersion || protocolVersion >= STRUCTURED_CONTENT_SINCE;
export const SERVER_INFO = { name: "upsc-jarvis-mcp-interview-prototype", version: APP_VERSION };

const rpcError = (id, code, message, data) => ({
  jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) },
});
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });

// One tool-result shape for success and both error paths, so the
// structuredContent gate cannot drift between them.
const toolResult = (id, output, isError, protocolVersion) =>
  rpcResult(id, {
    content: [{ type: "text", text: JSON.stringify(output) }],
    ...(supportsStructuredContent(protocolVersion) ? { structuredContent: output } : {}),
    isError,
  });

/**
 * Handle one JSON-RPC message. Returns a response object, or null for
 * notifications (caller should reply 202 with no body).
 * `options.protocolVersion` is the negotiated protocol for this connection
 * (Streamable HTTP: the MCP-Protocol-Version header on requests after
 * initialize); omitted means PROTOCOL_VERSION.
 * `options.authContext` is the transport-derived auth/session context
 * ({ owner_id, owner_explicit }), passed to tool handlers so a no-id
 * get_interview_setup only ever picks from the caller's own setups. It is
 * never read from the JSON-RPC message itself.
 */
export async function handleMcpMessage(store, msg, { protocolVersion, authContext } = {}) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(msg?.id, -32600, "Invalid Request: expected JSON-RPC 2.0 with a method");
  }
  // JSON-RPC: no id = notification (no response, and never execute a
  // tools/call that arrives as one); id null / non-scalar is invalid.
  if (msg.id === undefined) return null;
  if (msg.id === null || !["string", "number"].includes(typeof msg.id)) {
    return rpcError(null, -32600, "Invalid Request: id must be a string or number");
  }
  if (msg.params !== undefined && (typeof msg.params !== "object" || msg.params === null || Array.isArray(msg.params))) {
    return rpcError(msg.id, -32602, "Invalid params: expected an object");
  }

  switch (msg.method) {
    case "initialize":
      return rpcResult(msg.id, {
        protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(msg.params?.protocolVersion)
          ? msg.params.protocolVersion
          : PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        // Seen by the agent before any tool call: the silent-voice rule
        // must hold from the very first question, not only after setup.
        instructions:
          "Mock UPSC interview panel: call get_interview_setup once at " +
          "the start, set_current_speaker immediately before each " +
          "question, and save_interview_result once at the end. " +
          SILENT_VOICE_SUMMARY,
      });
    case "notifications/initialized":
    case "notifications/cancelled":
      // Reached only with an id (true notifications returned above): these
      // are not callable methods.
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, { tools: TOOL_DEFINITIONS });
    case "tools/call": {
      const name = msg.params?.name;
      const handler = TOOL_HANDLERS[name];
      if (!handler) return rpcError(msg.id, -32602, `Unknown tool: ${String(name).slice(0, 64)}`);
      try {
        const output = await handler(store, msg.params?.arguments ?? {}, authContext);
        return toolResult(msg.id, output, false, protocolVersion);
      } catch (err) {
        if (err instanceof ToolError) {
          // Tool-level error (not protocol error): the agent sees the message
          // and can correct itself mid-call instead of the call failing.
          const output = { error: err.code, message: err.message };
          return toolResult(msg.id, output, true, protocolVersion);
        }
        // Sanitized + retryable: never leak store/internal messages to the
        // agent, and a transient failure mid-voice-call should be a tool
        // error the agent can retry once, not a dead protocol exchange.
        const output = {
          error: "INTERNAL_RETRYABLE",
          message: "Temporary server error. Retry this call once; if it fails again, continue the interview and save at the end.",
        };
        return toolResult(msg.id, output, true, protocolVersion);
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method.slice(0, 64)}`);
  }
}
