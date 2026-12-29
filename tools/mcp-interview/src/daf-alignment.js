// DAF alignment adapter (2026-12-27 lane): tolerant normalization in
// front of the strict contract validators (src/app-contract.js), so the
// prototype works whichever way four open app/server decisions land:
//
//   1. coverage_gaps structured {subject, topic, severity, next_step}
//      vs plain strings      -> strings/partial objects are completed
//      with clearly-flagged defaults (see warnings); canonical stored
//      shape is always structured.
//   2. optional_subject / service_preference enum tokens vs free text
//      -> unambiguous free text maps to the enum token; unmappable
//      text is preserved verbatim in setup.profile (optional) or as
//      service "other" + a profile line (service), never silently
//      dropped. Ambiguous text (bare "IRS": IT or C&CE?) is unmappable.
//   3. advanced requires mock >= 50 vs coverage alone can be advanced
//      -> DECIDED 2026-12-27 (Claude): gate OFF by default for app
//      formula parity. computePreparationLevel defaults
//      requireMockForAdvanced:false and this adapter defaults
//      prepLevelGate:"off", so a claimed advanced without mock
//      evidence stands without warning. Explicit prepLevelGate:"warn"
//      flags it (PREP_LEVEL_GATE_WARNING, claim kept) and "enforce"
//      downgrades it to the gated formula (PREP_LEVEL_DOWNGRADED).
//      Board-ready always needs mock >= 60 evidence: a board-ready
//      claim above even the ungated formula still warns by default.
//   4. DAF text caps 160/200 vs 100 -> validator caps are the 200
//      superset (DAF_TEXT_MAX in app-contract.js); a stricter app-side
//      cap still works because compliant inputs pass unchanged.
//
// Safety rules: normalization never touches setup.candidate (the trial
// fake-only guard in deploy/worker.js stays the only place that checks
// it), never strips unknown/sensitive fields (the validator still
// refuses them), never truncates text to fit a cap, and warnings are
// {code, field} only - field paths, never values (trial daf.name may
// be the user's real name and must not reach logs/responses beyond the
// setup itself). Pure, Workers-safe, no transport, fake data only in
// tests. mode: "strict" returns the input untouched so flipping the
// decision to strict-only is a one-line change at the wiring sites
// (src/http.js PUT /app/setup, src/tools.js save_interview_result).

import {
  DAF_OPTIONAL_SUBJECTS, DAF_SERVICES, PREPARATION_LEVELS, GAP_SEVERITIES,
  computePreparationLevel,
} from "./app-contract.js";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const warn = (warnings, code, field) => warnings.push({ code, field });

// Lookup key for free text: case/punctuation-insensitive, "&" = "and".
const keyOf = (v) => v.toLowerCase().trim()
  .replace(/[.,]/g, " ")
  .replace(/&/g, " and ")
  .replace(/\s+/g, " ")
  .trim();

function aliasMap(canonical, aliases) {
  const map = new Map();
  for (const token of canonical) map.set(keyOf(token), token);
  for (const [alias, token] of Object.entries(aliases)) {
    map.set(keyOf(alias), token);
  }
  return map;
}

const OPTIONAL_ALIASES = aliasMap(DAF_OPTIONAL_SUBJECTS, {
  "psir": "Political Science & International Relations",
  "pol science": "Political Science & International Relations",
  "political science": "Political Science & International Relations",
  "pub ad": "Public Administration",
  "public admin": "Public Administration",
  "animal husbandry": "Animal Husbandry & Veterinary Science",
  "commerce": "Commerce & Accountancy",
  "maths": "Mathematics",
  "stats": "Statistics",
  "medical": "Medical Science",
  // A bare language name as the optional means its literature paper.
  "english": "English Literature",
  "hindi": "Hindi Literature",
  "urdu": "Urdu Literature",
  "sanskrit": "Sanskrit Literature",
});

const SERVICE_ALIASES = aliasMap(DAF_SERVICES, {
  "indian administrative service": "IAS",
  "indian foreign service": "IFS",
  "indian forest service": "IFoS",
  "indian police service": "IPS",
  "irs it": "IRS (IT)",
  "irs income tax": "IRS (IT)",
  "indian revenue service income tax": "IRS (IT)",
  "irs customs": "IRS (C&CE)",
  "irs c and ce": "IRS (C&CE)",
  "indian revenue service customs": "IRS (C&CE)",
  "indian audit and accounts service": "IAAS",
  "indian defence accounts service": "IDAS",
  "indian defense accounts service": "IDAS",
  "indian defence estates service": "IDES",
  "indian defense estates service": "IDES",
  "indian economic service": "IES",
  "indian information service": "IIS",
  "indian postal service": "IPoS",
  "indian railway accounts service": "IRAS",
  "indian railway management service": "IRMS",
  "indian railway protection force service": "IRPFS",
  "indian railway traffic service": "IRTS",
  "indian statistical service": "ISS",
  "indian trade service": "ITS",
  "indian corporate law service": "ICLS",
  "indian ordnance factories service": "IOFS",
  // Bare "IRS" is deliberately absent: IT vs C&CE is ambiguous, so it
  // falls through to "other" + a preserved profile line.
});

function mapOptional(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/\s+optional$/i, "");
  return OPTIONAL_ALIASES.get(keyOf(cleaned)) ?? null;
}

function mapService(value) {
  if (typeof value !== "string") return null;
  // Parentheses are punctuation here: "IRS (Income Tax)" -> alias key.
  const cleaned = value.replace(/[()]/g, " ");
  return SERVICE_ALIASES.get(keyOf(cleaned)) ?? null;
}

// Preserve unmappable free text where the board/agent will still see
// it. Returns false when preservation is impossible (profile not a
// usable array, already full, or line over the profile cap): callers
// must then leave the original value in place so the strict validator
// refuses the setup, instead of silently dropping the text while
// warning that it was moved.
function preserveInProfile(setup, about, line) {
  if (!Array.isArray(setup.profile) || setup.profile.length >= 100) return false;
  if (typeof line !== "string" || line.trim() === "" || line.length > 1000) return false;
  const entry = { about, line: line.trim() };
  const exists = setup.profile.some(
    (p) => isObj(p) && p.about === entry.about && p.line === entry.line);
  if (!exists) setup.profile.push(entry);
  return true;
}

function normalizeDaf(setup, warnings) {
  const daf = setup.daf;
  if (!isObj(daf)) return; // validator refuses non-object daf as-is
  const hadFields = Object.keys(daf).length > 0;

  if ("optional_subject" in daf && typeof daf.optional_subject === "string") {
    const mapped = mapOptional(daf.optional_subject);
    if (mapped === null) {
      if (preserveInProfile(setup, "optional subject", daf.optional_subject)) {
        delete daf.optional_subject;
        warn(warnings, "OPTIONAL_UNMAPPED_MOVED_TO_PROFILE",
          "setup.daf.optional_subject");
      }
      // Not preserved: keep the value; the validator refuses it.
    } else if (mapped !== daf.optional_subject) {
      daf.optional_subject = mapped;
      warn(warnings, "OPTIONAL_NORMALIZED", "setup.daf.optional_subject");
    }
  }

  if ("service_preference" in daf) {
    let list = daf.service_preference;
    if (typeof list === "string") {
      list = list.split(",").map((s) => s.trim()).filter(Boolean);
      warn(warnings, "SERVICE_NORMALIZED", "setup.daf.service_preference");
    }
    if (Array.isArray(list)) {
      const out = [];
      list.forEach((entry, i) => {
        const field = `setup.daf.service_preference[${i}]`;
        if (typeof entry !== "string") { out.push(entry); return; } // validator refuses
        const mapped = mapService(entry);
        if (mapped === null) {
          if (!preserveInProfile(setup, "service preference", entry)) {
            out.push(entry); // not preserved: validator refuses it
            return;
          }
          warn(warnings, "SERVICE_UNMAPPED_AS_OTHER", field);
          if (!out.includes("other")) out.push("other");
          return;
        }
        if (mapped !== entry) warn(warnings, "SERVICE_NORMALIZED", field);
        if (out.includes(mapped)) {
          warn(warnings, "SERVICE_DEDUPED", field);
          return;
        }
        out.push(mapped);
      });
      daf.service_preference = out;
    }
    // Non-string/non-array shapes are left for the validator to refuse.
  }

  // Moving the only field out must not leave an invalid empty daf -
  // but an originally-empty daf is the app's error, not repaired here.
  if (hadFields && Object.keys(daf).length === 0) delete setup.daf;
}

function normalizePreparationLevel(setup, warnings, prepLevelGate) {
  const prep = setup.preparation_level;
  if (!isObj(prep) || !PREPARATION_LEVELS.includes(prep.level) ||
      !isObj(prep.basis)) return; // validator handles malformed shapes
  let computed;
  try {
    computed = computePreparationLevel(prep.basis, {
      requireMockForAdvanced: prepLevelGate !== "off",
    }).level;
  } catch {
    return; // bad basis: validator refuses it, adapter does not repair
  }
  if (PREPARATION_LEVELS.indexOf(prep.level) <=
      PREPARATION_LEVELS.indexOf(computed)) return;
  if (prepLevelGate === "enforce") {
    prep.level = computed;
    warn(warnings, "PREP_LEVEL_DOWNGRADED", "setup.preparation_level.level");
  } else {
    // "warn", and default "off" when even the ungated formula is
    // below the claim (board-ready without mock >= 60 - that gate
    // stays on): keep the app's claim for the agent to verify by
    // probing, but flag it. An advanced claim never reaches here by
    // default, because the ungated formula itself yields advanced.
    warn(warnings, "PREP_LEVEL_GATE_WARNING", "setup.preparation_level.level");
  }
}

// options: { mode: "tolerant"|"strict",
//            prepLevelGate: "off" (default, app parity) | "warn" | "enforce" }
export function normalizeSetupForContract(body, options = {}) {
  const warnings = [];
  if (!isObj(body) || options.mode === "strict") {
    return { setup: isObj(body) ? structuredClone(body) : body, warnings };
  }
  const setup = structuredClone(body);
  normalizeDaf(setup, warnings);
  normalizePreparationLevel(setup, warnings, options.prepLevelGate ?? "off");
  return { setup, warnings };
}

const SEVERITY_ALIASES = {
  low: "low", minor: "low", mild: "low",
  moderate: "moderate", medium: "moderate", mid: "moderate",
  high: "high", severe: "high", major: "high", critical: "high",
};

// Plain-string and partial gaps -> canonical structured gaps. Defaults
// are flagged, never silent: severity "moderate", subject
// "unspecified" (unless the string is "Subject: topic"), next_step
// "Revise: <topic>". Empty strings, unknown extra fields and
// over-cap text are left for the validator to refuse - the adapter
// does not truncate or invent a topic.
export function normalizeCoverageGaps(gaps) {
  const warnings = [];
  if (!Array.isArray(gaps)) return { gaps, warnings };
  const out = gaps.map((gap, i) => {
    const field = `result.assessment.coverage_gaps[${i}]`;
    if (typeof gap === "string") {
      const text = gap.trim();
      if (text === "") return gap; // validator refuses
      const split = text.match(/^([^:]{1,60}):\s+(.+)$/s);
      const subject = split ? split[1].trim() : "unspecified";
      const topic = split ? split[2].trim() : text;
      warn(warnings, "GAP_STRING_NORMALIZED", field);
      return { subject, topic, severity: "moderate",
               next_step: `Revise: ${topic}` };
    }
    if (!isObj(gap)) return gap; // validator refuses
    const g = { ...gap };
    let defaulted = false;
    if (typeof g.severity === "string" &&
        !GAP_SEVERITIES.includes(g.severity)) {
      const mapped = SEVERITY_ALIASES[g.severity.trim().toLowerCase()];
      if (mapped) { g.severity = mapped; defaulted = true; }
    }
    if (!("severity" in g)) { g.severity = "moderate"; defaulted = true; }
    if (!("subject" in g)) { g.subject = "unspecified"; defaulted = true; }
    if (!("next_step" in g) && typeof g.topic === "string" &&
        g.topic.trim() !== "") {
      g.next_step = `Revise: ${g.topic.trim()}`;
      defaulted = true;
    }
    if (defaulted) warn(warnings, "GAP_FIELDS_DEFAULTED", field);
    return g;
  });
  return { gaps: out, warnings };
}

// options: { mode: "tolerant"|"strict" }
export function normalizeResultForContract(body, options = {}) {
  const warnings = [];
  if (!isObj(body) || options.mode === "strict") {
    return { result: isObj(body) ? structuredClone(body) : body, warnings };
  }
  const result = structuredClone(body);
  if (isObj(result.assessment) && "coverage_gaps" in result.assessment) {
    const normalized = normalizeCoverageGaps(result.assessment.coverage_gaps);
    result.assessment.coverage_gaps = normalized.gaps;
    warnings.push(...normalized.warnings);
  }
  return { result, warnings };
}
