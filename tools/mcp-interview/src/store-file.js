// Local-only JSON file store (Node APIs — NOT Workers-compatible, and must
// stay out of any future Worker bundle). Lets a local prototype run survive
// restarts so save/delete round-trips can be inspected by hand.
// On Cloudflare this is replaced by KV (speaker state, TTL) + D1 (results);
// see DESIGN.md. Contains fake data only.

import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const EMPTY = { sessions: {}, speaker: {}, results_by_key: {}, results_by_session: {} };

const bucket = (v) =>
  Object.assign(Object.create(null), v && typeof v === "object" && !Array.isArray(v) ? v : {});

export class FileStore {
  #path;
  #data = null;
  #loading = null;
  #queue = Promise.resolve();

  constructor(path) {
    if (!path) throw new Error("FileStore requires a path");
    this.#path = path;
  }

  async #load() {
    if (this.#data) return this.#data;
    // Cache the in-flight load so concurrent first calls share one read.
    this.#loading ??= (async () => {
      let parsed = {};
      try {
        parsed = JSON.parse(await readFile(this.#path, "utf8"));
      } catch (err) {
        if (err.code !== "ENOENT") throw err; // corrupt file: fail, don't wipe
      }
      // Null-prototype buckets: "__proto__" keys can never pollute anything.
      this.#data = {
        sessions: bucket(parsed.sessions), speaker: bucket(parsed.speaker),
        results_by_key: bucket(parsed.results_by_key),
        results_by_session: bucket(parsed.results_by_session),
      };
      return this.#data;
    })();
    return this.#loading;
  }

  #serialized(fn) {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.then(() => {}, () => {});
    return run;
  }

  async #flush() {
    await mkdir(dirname(this.#path), { recursive: true });
    const tmp = `${this.#path}.${globalThis.crypto.randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify(this.#data, null, 2), { mode: 0o600 });
    await rename(tmp, this.#path); // atomic-ish replace on same filesystem
  }

  async getSession(id) { return (await this.#load()).sessions[id] ?? null; }
  putSession(s) { return this.#serialized(async () => { (await this.#load()).sessions[s.session_id] = s; await this.#flush(); return s; }); }
  async getSpeakerState(id) { return (await this.#load()).speaker[id] ?? null; }
  putSpeakerState(id, st) { return this.#serialized(async () => { (await this.#load()).speaker[id] = st; await this.#flush(); return st; }); }
  async getResultByIdempotencyKey(k) { return (await this.#load()).results_by_key[k] ?? null; }
  async getResultBySession(id) { return (await this.#load()).results_by_session[id] ?? null; }
  putResult(r) {
    return this.#serialized(async () => {
      const d = await this.#load();
      d.results_by_key[r.idempotency_key] = r;
      d.results_by_session[r.session_id] = r;
      await this.#flush();
      return r;
    });
  }
  async listSessions() { return Object.values((await this.#load()).sessions); }
  clearSpeakerAndResults(id) {
    return this.#serialized(async () => {
      const d = await this.#load();
      delete d.speaker[id];
      delete d.results_by_session[id];
      for (const [key, r] of Object.entries(d.results_by_key)) {
        if (r.session_id === id) delete d.results_by_key[key];
      }
      await this.#flush();
    });
  }
  deleteSession(id) {
    return this.#serialized(async () => {
      const d = await this.#load();
      const existed = delete d.sessions[id];
      delete d.speaker[id];
      delete d.results_by_session[id];
      for (const [key, r] of Object.entries(d.results_by_key)) {
        if (r.session_id === id) delete d.results_by_key[key]; // purge orphans too
      }
      await this.#flush();
      return existed;
    });
  }
}
