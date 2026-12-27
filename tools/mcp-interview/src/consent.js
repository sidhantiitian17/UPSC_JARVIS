// Server-enforced consent (fake-data build). A candidate:"own" setup is
// refused unless a current, non-withdrawn consent record exists for the
// owner — and even then the trial guard in deploy/worker.js still refuses
// "own" on shared endpoints until Sidhant + Prashast sign off. Consent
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
