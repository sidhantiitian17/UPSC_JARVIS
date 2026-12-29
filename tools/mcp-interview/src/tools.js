// The three prototype MCP tools (exactly three, per the test plan).
// Pure handlers over a Store — no transport, no Node APIs, Workers-safe.
//
// Contract v1 (PR #86 docs/interview-room-protocol.md), legacy prototype
// shapes still accepted for non-contract (fake) sessions:
//   get_interview_setup({ interview_id? })      -> the PUT /app/setup body
//     - with no id: the latest WAITING setup (no result saved yet) among
//       the SAME OWNER's setups only. Owner comes from the auth/session
//       context (ctx.owner_id, set by the HTTP layer from the bearer
//       credential; OAuth `sub` later) and is stored on the session at
//       PUT /app/setup time — never taken from the setup body or tool args.
//   set_current_speaker({ interview_id, member, question })
//     - member is a board id, or null while the candidate answers
//       (legacy member_id / "none" still accepted).
//   save_interview_result({ interview_id, transcript, scorecard })
//     - interview_id is REQUIRED and must equal the setup's interview_id;
//       missing or mismatched is rejected (never filled in from session_id).
//     - scorecard {criteria[{id,score,comment}], summary}; written once.
//
// Validation failures throw ToolError with a stable `code`; the MCP layer
// turns them into isError tool results so a voice agent can recover and
// retry instead of the call dying (test-plan failure probe).

import {
  FAKE_CANDIDATE, FAKE_PANEL, FAKE_RUBRIC, FAKE_BOARD_SETTINGS, INTERVIEW_INSTRUCTIONS,
  FAKE_DAF, FAKE_SYLLABUS_COVERAGE, FAKE_PREPARATION_LEVEL,
} from "./fake-data.js";
import {
  INTERVIEW_ID_RE, NOW_QUESTION_MAX, validateResult, ContractError, isExpiredAppSession,
  SILENT_VOICE_RULE, SILENT_VOICE_SUMMARY, COVERAGE_SUBJECTS_MAX, GAP_SEVERITIES,
} from "./app-contract.js";
import { normalizeResultForContract } from "./daf-alignment.js";

export class ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const nowIso = () => new Date().toISOString();
// Fail closed: never fall back to Math.random for session/result ids.
const newId = (prefix) => `${prefix}_${globalThis.crypto.randomUUID()}`;

// Length caps: unbounded strings are a storage-abuse / panel-rendering hazard
// once this leaves localhost, and a voice agent never needs more than these.
export const LIMITS = {
  session_id: 128, idempotency_key: 128, member_id: 64, question: 2000,
  transcript_summary: 20000, comment: 2000, criterion: 128,
};
// Ids double as object keys in the file store, so reject "__proto__"-style
// keys and anything with whitespace/control characters outright.
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
function requireId(args, field) {
  const v = requireString(args, field, LIMITS[field] ?? 128);
  if (!ID_RE.test(v) || RESERVED_IDS.has(v)) {
    throw new ToolError("INVALID_ARGUMENT", `${field} has an invalid format`);
  }
  return v;
}

function requireString(args, field, max = 2000) {
  const v = args?.[field];
  if (typeof v !== "string" || v.trim() === "") {
    throw new ToolError("INVALID_ARGUMENT", `${field} must be a non-empty string`);
  }
  if (v.length > max) {
    throw new ToolError("INVALID_ARGUMENT", `${field} must be at most ${max} characters`);
  }
  return v;
}
function optionalString(args, field, max) {
  const v = args?.[field] ?? "";
  if (typeof v !== "string" || v.length > max) {
    throw new ToolError("INVALID_ARGUMENT", `${field} must be a string of at most ${max} characters`);
  }
  return v;
}
function normalizeArgs(args) {
  if (args === undefined || args === null) return {};
  if (typeof args !== "object" || Array.isArray(args)) {
    throw new ToolError("INVALID_ARGUMENT", "arguments must be an object");
  }
  return args;
}

// Auth/session context, supplied by the transport (HTTP layer), never by
// tool arguments: { owner_id, owner_explicit }. owner_id identifies whose
// setups a no-id get_interview_setup may pick from. No context at all means
// the unauthenticated localhost prototype flow: owner "local", not explicit,
// so the legacy fake-setup fallback still applies. An explicit owner (any
// authenticated credential, or a direct caller passing owner_id) never gets
// another owner's setup and never gets an invented fake one either.
export const LOCAL_OWNER_ID = "local";
function normalizeContext(ctx) {
  if (ctx === undefined || ctx === null) {
    return { owner_id: LOCAL_OWNER_ID, owner_explicit: false };
  }
  if (typeof ctx !== "object" || Array.isArray(ctx)) {
    throw new ToolError("INVALID_ARGUMENT", "auth context must be an object");
  }
  const ownerId = ctx.owner_id ?? LOCAL_OWNER_ID;
  if (typeof ownerId !== "string" || ownerId.trim() === "" || ownerId.length > 128 ||
      /[\u0000-\u001f\u007f]/.test(ownerId)) {
    throw new ToolError("INVALID_ARGUMENT", "owner_id in auth context is invalid");
  }
  return {
    owner_id: ownerId,
    owner_explicit: ctx.owner_explicit ?? ("owner_id" in ctx),
  };
}
// Sessions stored before owner scoping (or inserted directly) have no
// owner_id; they belong to the local prototype owner only, so an explicit
// named owner can never pick one up by accident.
const sessionOwnerId = (session) => session?.owner_id ?? LOCAL_OWNER_ID;

// interview_id and its legacy alias session_id may both be sent, but they
// must agree: silently preferring one could act on the wrong interview.
function resolveIdArg(args) {
  const { interview_id: interviewId, session_id: sessionId } = args;
  if (interviewId !== undefined && interviewId !== null &&
      sessionId !== undefined && sessionId !== null &&
      interviewId !== sessionId) {
    throw new ToolError(
      "INTERVIEW_ID_MISMATCH",
      "interview_id does not match session_id; send the setup's interview_id only.",
    );
  }
  return interviewId ?? sessionId;
}

// Serialize tool mutations within this process: parallel tool calls from a
// voice agent must not race seq assignment or the idempotency check.
// (Multi-isolate Workers still need the D1 unique key / Durable Object in
// DESIGN.md — this lock is single-process only.)
let queue = Promise.resolve();
export function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.then(() => {}, () => {});
  return run;
}

export function fakeSetupSnapshot() {
  // Deep copy so callers can never mutate the shared fake fixtures.
  return structuredClone({
    candidate_kind: "fake",
    daf: FAKE_DAF,
    syllabus_coverage: FAKE_SYLLABUS_COVERAGE,
    preparation_level: FAKE_PREPARATION_LEVEL,
    candidate: FAKE_CANDIDATE,
    panel: FAKE_PANEL,
    rubric: FAKE_RUBRIC,
    board_settings: FAKE_BOARD_SETTINGS,
    instructions: INTERVIEW_INSTRUCTIONS,
  });
}

// Server-side silent-voice injection: every setup handed to the agent
// starts with the canonical rule, even when the app omitted it from
// setup.rules (the app's own rules follow verbatim). Already-canonical
// setups are returned unchanged, so re-reads never duplicate it. The
// stored setup is never mutated - injection happens on the clone.
function withSilentVoiceRule(setup) {
  const out = structuredClone(setup);
  const rules = Array.isArray(out.rules) ? out.rules : [];
  if (!rules.includes(SILENT_VOICE_RULE)) out.rules = [SILENT_VOICE_RULE, ...rules];
  return out;
}

export function getInterviewSetup(store, args, ctx) {
  return serialized(() =>
    getInterviewSetupInner(store, normalizeArgs(args), normalizeContext(ctx)));
}
async function getInterviewSetupInner(store, args, ctx) {
  let sessionId = resolveIdArg(args);
  if (sessionId !== undefined && sessionId !== null) {
    sessionId = requireId({ session_id: sessionId }, "session_id");
  }
  if (!sessionId) {
    // Contract flow: the app already PUT the setup and the agent may call
    // with no id (the bearer credential identifies the owner) -> the latest
    // waiting setup among THIS OWNER's setups only. "Waiting" = no result
    // saved yet; an in-progress interview (speaker set, setup already
    // fetched) stays eligible so a reconnect/retry re-reads the same setup.
    const sessions = store.listSessions ? await store.listSessions() : [];
    // Purge expired setups on sight (#130: 24h expiry must actually
    // delete, not just hide - an old setup may carry a real daf.name).
    for (const x of sessions) {
      if (isExpiredAppSession(x)) await store.deleteSession(x.session_id);
    }
    const candidates = sessions
      .filter((x) => x.app_setup && !isExpiredAppSession(x) &&
                     sessionOwnerId(x) === ctx.owner_id)
      .sort((a, b) =>
        ((b.app_setup_at_ms ?? 0) - (a.app_setup_at_ms ?? 0)) ||
        ((b.app_setup_seq ?? 0) - (a.app_setup_seq ?? 0)));
    for (const candidate of candidates) {
      const result = store.getResultBySession
        ? await store.getResultBySession(candidate.session_id) : null;
      if (!result?.app_result) return withSilentVoiceRule(candidate.app_setup);
    }
    if (ctx.owner_explicit) {
      // Authenticated owner with nothing waiting: say so, and never fall
      // back to another owner's setup or an invented fake one. The message
      // reveals nothing about other owners' setups.
      throw new ToolError(
        "SETUP_NOT_FOUND",
        "No waiting setup for this owner yet. The app must PUT /app/setup first.",
      );
    }
    sessionId = newId("sess"); // legacy unauthenticated local flow only
  }

  let session = await store.getSession(sessionId);
  if (session && isExpiredAppSession(session)) {
    await store.deleteSession(sessionId); // unfetched data goes after a day
    session = null;
  }
  // Owner-scoped explicit id: cross-owner is indistinguishable not-found.
  if (session && ctx.owner_explicit &&
      sessionOwnerId(session) !== ctx.owner_id) {
    throw new ToolError("SETUP_NOT_FOUND",
      "No setup for this interview_id yet. The app must PUT /app/setup first.");
  }
  if (session?.app_setup) return withSilentVoiceRule(session.app_setup);
  if (!session && INTERVIEW_ID_RE.test(sessionId)) {
    // A contract interview_id the app has not PUT yet: "not there yet",
    // never invent a fake setup for it.
    throw new ToolError(
      "SETUP_NOT_FOUND",
      "No setup for this interview_id yet. The app must PUT /app/setup first.",
    );
  }
  if (!session) {
    // Legacy prototype flow only (non-contract ids): create-on-first-fetch
    // with the fake snapshot, so a retried call reuses the session.
    session = {
      session_id: sessionId, owner_id: ctx.owner_id,
      created_at: nowIso(), setup_snapshot: fakeSetupSnapshot(),
    };
    await store.putSession(session);
  }
  // Legacy fake path: instructions carry the canonical rule in full
  // (fake-data.js); prepend it for snapshots stored before it existed.
  const snapshot = structuredClone(session.setup_snapshot);
  if (typeof snapshot.instructions === "string" &&
      !snapshot.instructions.includes(SILENT_VOICE_RULE)) {
    snapshot.instructions = `${SILENT_VOICE_RULE} ${snapshot.instructions}`;
  }
  return { session_id: session.session_id, ...snapshot };
}

async function requireSession(store, sessionId, ctx) {
  let session = await store.getSession(sessionId);
  if (session && isExpiredAppSession(session)) {
    await store.deleteSession(sessionId);
    session = null;
  }
  if (session && ctx?.owner_explicit &&
      sessionOwnerId(session) !== ctx.owner_id) session = null;
  if (!session) {
    throw new ToolError(
      "SESSION_NOT_FOUND",
      `Unknown interview/session "${sessionId}". The app must PUT /app/setup, then call get_interview_setup.`,
    );
  }
  return session;
}

export function setCurrentSpeaker(store, args, ctx) {
  return serialized(() =>
    setCurrentSpeakerInner(store, normalizeArgs(args), normalizeContext(ctx)));
}
async function setCurrentSpeakerInner(store, args, ctx) {
  const sessionId = requireId({ session_id: resolveIdArg(args) }, "session_id");
  // Contract: member is a board id, or null while the candidate answers.
  // Legacy aliases kept: member_id, and "none" for the clear call. Both
  // spellings may be sent but must agree (same rule as interview_id /
  // session_id): silently preferring one could clear the panel while
  // the agent believes a member is speaking, or vice versa.
  const normalizeMember = (v) => (v === "none" ? null : v);
  if ("member" in args && "member_id" in args &&
      normalizeMember(args.member) !== normalizeMember(args.member_id)) {
    throw new ToolError("INVALID_ARGUMENT",
      "member does not match member_id; send member only (null while the candidate answers).");
  }
  let memberId = normalizeMember("member" in args ? args.member : args.member_id);
  if (memberId !== null &&
      (typeof memberId !== "string" || memberId.trim() === "" || memberId.length > LIMITS.member_id)) {
    throw new ToolError("INVALID_ARGUMENT", "member must be a board member id, or null while the candidate answers");
  }
  const session = await requireSession(store, sessionId, ctx);
  const boardIds = session.app_setup
    ? session.app_setup.board.map((m) => m.member)
    : session.setup_snapshot.panel.map((m) => m.id);
  if (memberId !== null && !boardIds.includes(memberId)) {
    throw new ToolError(
      "UNKNOWN_MEMBER",
      `Unknown member "${memberId}". Valid ids: ${boardIds.join(", ")}, or null while the candidate answers.`,
    );
  }
  // Contract caps the question at 600 chars (GET /app/now); legacy fake
  // sessions keep the old 2000 cap.
  const questionMax = session.app_setup ? NOW_QUESTION_MAX : LIMITS.question;
  const question = optionalString(args, "question", questionMax);
  if (memberId !== null && question.trim() === "") {
    throw new ToolError("INVALID_ARGUMENT", "question is required when a member is speaking");
  }

  const prev = await store.getSpeakerState(sessionId);
  const lastSeq = prev?.seq ?? 0;
  let seq = args.seq;
  if (seq === undefined || seq === null) {
    seq = lastSeq + 1; // server-assigned; grows with each call (contract)
  } else {
    if (!Number.isInteger(seq) || seq < 1) {
      throw new ToolError("INVALID_ARGUMENT", "seq must be a positive integer");
    }
    if (seq <= lastSeq) {
      return { ok: false, stale: true, last_seq: lastSeq, server_time: nowIso() };
    }
  }

  const nowMs = Date.now();
  const state = {
    current_member_id: memberId,
    member: memberId,
    question: memberId === null ? "" : question,
    seq,
    updated_at: new Date(nowMs).toISOString(),
    updated_at_ms: nowMs, // server clock, for age_ms in GET /app/now
  };
  await store.putSpeakerState(sessionId, state);
  return { ok: true, interview_id: sessionId, seq, server_time: state.updated_at };
}

export function saveInterviewResult(store, args, ctx) {
  return serialized(() =>
    saveInterviewResultInner(store, normalizeArgs(args), normalizeContext(ctx)));
}
async function saveInterviewResultInner(store, args, ctx) {
  const sessionId = requireId({ session_id: resolveIdArg(args) }, "session_id");

  // Contract shape (PR #86): { interview_id, transcript[], scorecard:
  // {criteria[{id,score,comment}], summary} } — exactly what GET /app/result
  // returns. interview_id is REQUIRED and must be the setup's interview_id:
  // it is never filled in from session_id, so a result can never silently
  // land on an interview the agent did not name. (version is still
  // defaulted to 1 when omitted.) Written once: an identical retry
  // deduplicates, a different second result is refused.
  const isContractShape = Array.isArray(args.transcript) ||
    (args.scorecard && !Array.isArray(args.scorecard));
  const peek = await store.getSession(sessionId);
  if (isContractShape || peek?.app_setup) {
    if (args.interview_id === undefined || args.interview_id === null) {
      throw new ToolError("INVALID_ARGUMENT",
        "save_interview_result must include interview_id, exactly as in the setup from get_interview_setup; session_id alone is not enough.");
    }
    if (!INTERVIEW_ID_RE.test(args.interview_id)) {
      throw new ToolError("INVALID_ARGUMENT",
        "interview_id must be the setup's interview_id (32 hex digits).");
    }
    if (!isContractShape) {
      throw new ToolError("INVALID_ARGUMENT",
        "This interview uses the contract result shape: transcript[] + scorecard{criteria[{id,score,comment}],summary} (criteria: facts, balance, ethics, structure).");
    }
    const session = await requireSession(store, sessionId, ctx);
    const setupInterviewId = session.app_setup?.interview_id ?? session.session_id;
    if (args.interview_id !== setupInterviewId) {
      throw new ToolError("INTERVIEW_ID_MISMATCH",
        "interview_id does not match the setup's interview_id for this interview; re-read get_interview_setup and save with its interview_id.");
    }
    let appResult;
    let alignmentWarnings = [];
    try {
      const { session_id: _s, idempotency_key: _k, ...rest } = args;
      // DAF alignment adapter: plain-string / partial coverage_gaps
      // normalize to structured objects (defaults flagged in
      // warnings) before the strict validator; stored result is
      // always the canonical structured shape.
      const aligned = normalizeResultForContract({ version: 1, ...rest });
      alignmentWarnings = aligned.warnings;
      appResult = validateResult(aligned.result, setupInterviewId, {
        // A calibrated setup (preparation_level sent) must get an
        // assessment back: assessed level + coverage gaps + strengths.
        requireAssessment: Boolean(session.app_setup?.preparation_level),
      });
    } catch (err) {
      if (err instanceof ContractError) throw new ToolError(err.code, err.message);
      throw err;
    }
    if (session.app_setup) {
      const boardIds = session.app_setup.board.map((m) => m.member);
      for (const turn of appResult.transcript) {
        if (!boardIds.includes(turn.member)) {
          throw new ToolError("UNKNOWN_MEMBER",
            `transcript member "${turn.member}" is not on the board (${boardIds.join(", ")}).`);
        }
      }
    }
    const prior = await store.getResultBySession(sessionId);
    if (prior?.app_result) {
      if (JSON.stringify(prior.app_result) === JSON.stringify(appResult)) {
        return { ok: true, interview_id: sessionId, result_id: prior.result_id,
                 saved_at: prior.saved_at, deduplicated: true,
                 ...(alignmentWarnings.length
                   ? { warnings: alignmentWarnings } : {}) };
      }
      throw new ToolError("RESULT_ALREADY_SAVED",
        "A different result is already saved for this interview; the result is written once.");
    }
    // Idempotency key is structurally owner/session bound (Dot
    // review): an explicit key is namespaced under owner+session, so
    // two owners (or two sessions) reusing the same explicit key can
    // never collide in the by-key index or dedup against each other.
    const explicitKey = args.idempotency_key === undefined ||
        args.idempotency_key === null
      ? null : requireId(args, "idempotency_key");
    const result = {
      result_id: newId("res"), session_id: sessionId,
      idempotency_key: explicitKey
        ? `${ctx.owner_id}:${sessionId}:${explicitKey}`
        : `${ctx.owner_id}:app:${sessionId}`,
      app_result: appResult, saved_at: nowIso(),
    };
    await store.putResult(result);
    return { ok: true, interview_id: sessionId, result_id: result.result_id,
             saved_at: result.saved_at, deduplicated: false,
             ...(alignmentWarnings.length
               ? { warnings: alignmentWarnings } : {}) };
  }

  // Authorize FIRST (Dot review): the owner check on the session runs
  // before any existing-result lookup, so a caller can never probe or
  // dedup against a session that is not theirs.
  const session = await requireSession(store, sessionId, ctx);
  // Idempotency key is structurally owner/session bound: B reusing
  // A's explicit key (or A reusing it on another session) is a fresh
  // key, never a collision or a cross-session leak.
  const idempotencyKey =
    `${ctx.owner_id}:${sessionId}:${requireId(args, "idempotency_key")}`;

  // Idempotency before payload validation: a retry after a timeout (even one
  // with a mangled/partial payload) returns the original result.
  const existing = await store.getResultByIdempotencyKey(idempotencyKey);
  if (existing) {
    if (existing.session_id !== sessionId) {
      throw new ToolError(
        "IDEMPOTENCY_KEY_REUSED",
        "idempotency_key was already used for a different session",
      );
    }
    return { result_id: existing.result_id, saved_at: existing.saved_at, deduplicated: true };
  }
  // One final result per session: a second save under a fresh key must not
  // orphan the first result (which deletion would then miss).
  if (await store.getResultBySession(sessionId)) {
    throw new ToolError(
      "RESULT_ALREADY_SAVED",
      "A result is already saved for this session; retry with the original idempotency_key to fetch it.",
    );
  }
  const transcriptSummary = requireString(args, "transcript_summary", LIMITS.transcript_summary);
  const overallComment = optionalString(args, "overall_comment", LIMITS.comment);

  if (!Array.isArray(args.scorecard) || args.scorecard.length === 0 || args.scorecard.length > 20) {
    throw new ToolError("INVALID_ARGUMENT", "scorecard must be a non-empty array of at most 20 entries");
  }
  const rubricByCriterion = new Map(
    session.setup_snapshot.rubric.map((r) => [r.criterion, r.max_marks]),
  );
  const seen = new Set();
  const scorecard = args.scorecard.map((entry, i) => {
    if (!entry || typeof entry !== "object") {
      throw new ToolError("INVALID_ARGUMENT", `scorecard[${i}] must be an object`);
    }
    const criterion = requireString(entry, "criterion", LIMITS.criterion);
    if (!rubricByCriterion.has(criterion)) {
      throw new ToolError(
        "UNKNOWN_CRITERION",
        `Unknown criterion "${criterion}". Valid: ${[...rubricByCriterion.keys()].join(", ")}`,
      );
    }
    if (seen.has(criterion)) {
      throw new ToolError("INVALID_ARGUMENT", `Duplicate criterion "${criterion}" in scorecard`);
    }
    seen.add(criterion);
    const marks = entry.marks;
    const max = rubricByCriterion.get(criterion);
    if (typeof marks !== "number" || !Number.isFinite(marks) || marks < 0 || marks > max) {
      throw new ToolError(
        "INVALID_MARKS",
        `marks for "${criterion}" must be a number between 0 and ${max}`,
      );
    }
    const comment = optionalString(entry, "comment", LIMITS.comment);
    return { criterion, marks, max_marks: max, comment };
  });

  const result = {
    result_id: newId("res"),
    session_id: sessionId,
    scorecard,
    total_marks: scorecard.reduce((sum, e) => sum + e.marks, 0),
    max_total_marks: scorecard.reduce((sum, e) => sum + e.max_marks, 0),
    transcript_summary: transcriptSummary,
    overall_comment: overallComment,
    idempotency_key: idempotencyKey,
    saved_at: nowIso(),
  };
  await store.putResult(result);
  return { result_id: result.result_id, saved_at: result.saved_at, deduplicated: false };
}

export const TOOL_HANDLERS = {
  get_interview_setup: getInterviewSetup,
  set_current_speaker: setCurrentSpeaker,
  save_interview_result: saveInterviewResult,
};

export const TOOL_DEFINITIONS = [
  {
    name: "get_interview_setup",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Fetch the interview setup the app sent (PUT /app/setup): version, " +
      "interview_id, language, style, minutes, topics (user-written, NOT " +
      "filtered to covered syllabus - always askable), profile lines, " +
      "board (member/plate/voice), rubric " +
      "and rules, plus optionally candidate (fake|own), daf (the " +
      "candidate's structured DAF: cadre_preference list, exam/interview " +
      "medium and languages_known, education marks_pct/division, " +
      "gap_years/gap_reason, attempt_number/previous_attempt_stage, " +
      "service_preference, optional_subject), syllabus_coverage " +
      "(per-subject covered " +
      `topics/fraction, subjects up to ${COVERAGE_SUBJECTS_MAX}) and preparation_level ` +
      "(foundation|developing|advanced|board-ready with its basis). " +
      "syllabus_coverage and preparation_level may be absent (nothing " +
      "counted / level not known yet): then ask from the DAF and user " +
      "topics. Ask syllabus questions ONLY from covered topics, the DAF " +
      "and user-supplied setup.topics, never from other uncovered " +
      "syllabus; calibrate difficulty to preparation_level when present " +
      "and probe depth inside covered/user topics to assess the true level. " +
      "Call once at the start. " +
      "interview_id may be omitted: the server then returns the latest " +
      "waiting setup (no result saved yet) belonging to the same owner " +
      "as the authenticated credential, and an error if none is waiting. " +
      "The returned rules always start with the server-injected " +
      "silent-voice rule, even if the app omitted it. " +
      SILENT_VOICE_SUMMARY,
    inputSchema: {
      type: "object",
      properties: {
        interview_id: { type: "string", pattern: "^[0-9a-fA-F]{32}$", description: "From the app setup; omit to fetch your latest waiting setup." },
        session_id: { type: "string", description: "Legacy prototype alias for interview_id." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "set_current_speaker",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description:
      "Signal which board member is about to speak, with question set " +
      "to the exact full text about to be spoken, including any " +
      "greeting/welcome (at most 600 characters) - e.g. the " +
      "Chairperson's opening welcome and first question together in " +
      "one call, never the question alone. Call immediately BEFORE " +
      "speaking. Use member null while the candidate answers. The app polls " +
      "this as GET /app/now; seq grows with each call. " +
      SILENT_VOICE_SUMMARY,
    inputSchema: {
      type: "object",
      properties: {
        interview_id: { type: "string", pattern: "^[0-9a-fA-F]{32}$" },
        session_id: { type: "string", description: "Legacy prototype alias." },
        member: { type: ["string", "null"], description: "Board member id from the setup, or null while the candidate answers." },
        member_id: { type: "string", description: "Legacy alias for member (\"none\" clears)." },
        question: { type: "string", maxLength: 600, description: "Exact full text about to be spoken, including any greeting/welcome (welcome + first question together); never the question alone." },
        seq: { type: "integer", minimum: 1, description: "Optional; server assigns a growing seq if omitted." },
      },
      required: ["member"],
      additionalProperties: false,
    },
  },
  {
    name: "save_interview_result",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description:
      "Save the final result once, at the end. interview_id is required " +
      "and must be exactly the interview_id from the setup returned by " +
      "get_interview_setup; a missing or mismatched interview_id is " +
      "rejected. Include transcript turns (member/question/answer, at " +
      "most 60) and a scorecard with all four criteria once (facts, " +
      "balance, ethics, structure; INTEGER score 0-100, comment) plus a " +
      "summary. Transcript questions must be non-empty. " +
      "If the setup carried preparation_level, assessment is also required: " +
      "assessed_preparation_level (the level the answers actually showed), " +
      "coverage_gaps[{subject, topic, severity, next_step}] (structured " +
      "objects preferred, severity low|moderate|high; plain-string gaps " +
      "are accepted and normalized with defaults flagged in warnings) and " +
      "strong_areas[]. " +
      "The app reads it as GET /app/result. Retrying with the identical " +
      "result is safe.",
    inputSchema: {
      type: "object",
      properties: {
        interview_id: { type: "string", pattern: "^[0-9a-fA-F]{32}$", description: "Required: the setup's interview_id, copied exactly." },
        session_id: { type: "string", description: "Legacy prototype alias." },
        version: { type: "integer", enum: [1] },
        transcript: {
          type: "array", maxItems: 60,
          items: {
            type: "object",
            properties: {
              member: { type: "string" },
              question: { type: "string", minLength: 1, maxLength: 500 },
              answer: { type: "string", maxLength: 6000 },
            },
            required: ["member", "question", "answer"],
            additionalProperties: false,
          },
        },
        scorecard: {
          type: "object",
          properties: {
            criteria: {
              type: "array", minItems: 4, maxItems: 4,
              items: {
                type: "object",
                properties: {
                  id: { type: "string", enum: ["facts", "balance", "ethics", "structure"] },
                  score: { type: "integer", minimum: 0, maximum: 100 },
                  comment: { type: "string", maxLength: 600 },
                },
                required: ["id", "score", "comment"],
                additionalProperties: false,
              },
            },
            summary: { type: "string", maxLength: 1500 },
          },
          required: ["criteria", "summary"],
          additionalProperties: false,
        },
        assessment: {
          type: "object",
          description: "Required when the setup carried preparation_level.",
          properties: {
            assessed_preparation_level: {
              type: "string",
              enum: ["foundation", "developing", "advanced", "board-ready"],
            },
            coverage_gaps: {
              type: "array", maxItems: 20,
              items: {
                type: "object",
                properties: {
                  subject: { type: "string", maxLength: 200 },
                  topic: { type: "string", maxLength: 200 },
                  severity: { type: "string", enum: GAP_SEVERITIES },
                  next_step: { type: "string", maxLength: 300 },
                },
                required: ["subject", "topic", "severity", "next_step"],
                additionalProperties: false,
              },
            },
            strong_areas: {
              type: "array", maxItems: 20,
              items: { type: "string", maxLength: 300 },
            },
            note: { type: "string", maxLength: 600 },
          },
          required: ["assessed_preparation_level", "coverage_gaps", "strong_areas"],
          additionalProperties: false,
        },
      },
      required: ["interview_id", "transcript", "scorecard"],
      additionalProperties: false,
    },
  },
];
