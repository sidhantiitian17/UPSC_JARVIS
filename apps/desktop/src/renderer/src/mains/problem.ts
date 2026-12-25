import { ApiError } from '../api/client'

/** The service's own words for a refusal, or a plain sentence when it gave none. */
export function problem(error: unknown): string {
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string'
    ? detail
    : 'That did not work. Check that the local service is running, then try again.'
}
