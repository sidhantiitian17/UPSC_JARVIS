// Server-enforced consent (fake-data build). Any setup carrying
// personal field groups (daf/profile/syllabus_coverage/
// preparation_level/topics) is refused unless a current,
// non-withdrawn consent record covering those groups exists for the
// owner — whatever its candidate label says (audit M1, 2026-12-29:
// the label is not trusted, invented vs real DAF is indistinguishable
// server-side, so the trial flow grants consent first). Even with
// consent the trial guard in deploy/worker.js still refuses "own" on
// shared endpoints until the owner signs off. Consent
// records contain NO DAF values, only field-group names, and live outside
// the 24h interview-data purge path.

export const CONSENT_VERSION = "2026-12-27.v1";
export const CONSENT_FIELD_GROUPS = [
  "daf", "profile", "syllabus_coverage", "preparation_level", "topics",
];

export function validateConsentBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "consent body must be an object" };
  }
  if (body.version !== CONSENT_VERSION) {
    return { error: `consent version must be ${CONSENT_VERSION}` };
  }
  const groups = body.scope_of_fields ?? CONSENT_FIELD_GROUPS;
  if (!Array.isArray(groups) ||
      groups.some((g) => !CONSENT_FIELD_GROUPS.includes(g))) {
    return { error: "scope_of_fields must list known field groups only" };
  }
  return { record: {
    version: CONSENT_VERSION,
    scope_of_fields: [...new Set(groups)],
  } };
}

export const consentCurrent = (record) =>
  Boolean(record && !record.withdrawn_at &&
          record.version === CONSENT_VERSION);

// Field groups actually present in a setup body (post-validation shape).
export function presentFieldGroups(setup) {
  const present = [];
  if (setup?.daf) present.push("daf");
  if (setup?.profile?.length) present.push("profile");
  if (setup?.syllabus_coverage) present.push("syllabus_coverage");
  if (setup?.preparation_level) present.push("preparation_level");
  if (setup?.topics?.length) present.push("topics");
  return present;
}

// Groups present in the setup but outside the consent record's scope.
// Empty = covered. A record without scope_of_fields covers nothing.
export function consentMissingGroups(record, setup) {
  const granted = new Set(record?.scope_of_fields ?? []);
  return presentFieldGroups(setup).filter((g) => !granted.has(g));
}
