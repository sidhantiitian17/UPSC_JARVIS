// Store interface (all methods async, so a Cloudflare KV/D1 adapter can
// implement the same shape later — see DESIGN.md).
//
//   getSession(sessionId)            -> session | null
//   putSession(session)              -> session
//   getSpeakerState(sessionId)       -> speakerState | null
//   putSpeakerState(sessionId, st)   -> st
//   getResultByIdempotencyKey(key)   -> result | null
//   getResultBySession(sessionId)    -> result | null
//   putResult(result)                -> result
//   deleteSession(sessionId)         -> boolean (delete path; not an MCP tool)
//
// Session:      { session_id, owner_id, created_at, setup_snapshot,
//                 app_setup?, app_setup_at_ms?, app_setup_seq? }
//               owner_id comes from the auth context (see http.js/tools.js);
//               sessions without one belong to the local prototype owner.
// SpeakerState: { current_member_id, question, seq, updated_at }
// Result:       { result_id, session_id, scorecard, transcript_summary,
//                 overall_comment, idempotency_key, saved_at }
//
// This file uses no Node APIs and is Workers-safe. The local file-backed
// store lives in store-file.js (Node-only, excluded from any Worker bundle).

export class InMemoryStore {
  #sessions = new Map();
  #speaker = new Map();
  #resultsByKey = new Map();
  #resultsBySession = new Map();
  #consent = new Map(); // owner_id -> consent record (no DAF values)

  async getSession(sessionId) {
    return this.#sessions.get(sessionId) ?? null;
  }
  async putSession(session) {
    this.#sessions.set(session.session_id, session);
    return session;
  }
  async getSpeakerState(sessionId) {
    return this.#speaker.get(sessionId) ?? null;
  }
  async putSpeakerState(sessionId, state) {
    this.#speaker.set(sessionId, state);
    return state;
  }
  async getResultByIdempotencyKey(key) {
    return this.#resultsByKey.get(key) ?? null;
  }
  async putResult(result) {
    this.#resultsByKey.set(result.idempotency_key, result);
    this.#resultsBySession.set(result.session_id, result);
    return result;
  }
  async getResultBySession(sessionId) {
    return this.#resultsBySession.get(sessionId) ?? null;
  }
  async listSessions() {
    return [...this.#sessions.values()];
  }
  // PUT /app/setup replacement: old speaker + result go, session stays.
  async clearSpeakerAndResults(sessionId) {
    this.#speaker.delete(sessionId);
    this.#resultsBySession.delete(sessionId);
    for (const [key, result] of this.#resultsByKey) {
      if (result.session_id === sessionId) this.#resultsByKey.delete(key);
    }
  }
  async deleteSession(sessionId) {
    const existed = this.#sessions.delete(sessionId);
    this.#speaker.delete(sessionId);
    this.#resultsBySession.delete(sessionId);
    // Purge EVERY result for the session, not just the latest: deletion
    // must not leave an orphaned result reachable by its idempotency key.
    for (const [key, result] of this.#resultsByKey) {
      if (result.session_id === sessionId) this.#resultsByKey.delete(key);
    }
    return existed;
  }
  // Consent records: outside the 24h purge, keyed by owner, no DAF values.
  async getConsent(ownerId) {
    return this.#consent.get(ownerId) ?? null;
  }
  async putConsent(ownerId, record) {
    this.#consent.set(ownerId, record);
    return record;
  }
  async deleteConsent(ownerId) {
    return this.#consent.delete(ownerId);
  }
  // Delete-all for one owner (consent withdrawal / account deletion).
  // Counts only; other owners untouched. The consent record is NOT
  // touched here: withdrawal keeps it as the audit trail (withdrawn_at
  // marks it), while DELETE /app/data/all removes it via deleteConsent.
  async deleteAllForOwner(ownerId) {
    let deleted = 0;
    for (const session of [...this.#sessions.values()]) {
      if ((session.owner_id ?? "local") === ownerId) {
        if (await this.deleteSession(session.session_id)) deleted++;
      }
    }
    return deleted;
  }
}
