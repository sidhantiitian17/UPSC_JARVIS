import type { components } from '@jarvis/shared'
import { api, ApiError } from './client'

type Schemas = components['schemas']
export type OwnerStatus = Schemas['OwnerStatus']
export type OwnerBranch = Schemas['BranchOut']
export type OptionalStatus = Schemas['OptionalStatusOut']

const node = (id: string): string => encodeURIComponent(id)

export const getOwnerStatus = (): Promise<OwnerStatus> => api('GET', '/syllabus/owner-review')
export const getOwnerBranch = (id: string): Promise<OwnerBranch> =>
  api('GET', `/syllabus/owner-review/branch/${node(id)}`)
export const setReviewed = (
  node_ids: string[],
  reviewed: boolean,
  expected_roster_sha256: string
): Promise<OwnerStatus> =>
  api('POST', '/syllabus/owner-review', { node_ids, reviewed, expected_roster_sha256 })
export const setTargetPages = (
  id: string,
  target_pages: number | null,
  expected_roster_sha256: string
): Promise<OwnerStatus> =>
  api('PUT', `/syllabus/owner-review/targets/${node(id)}`, { target_pages, expected_roster_sha256 })
export const forgetLapsedChoice = (id: string): Promise<OwnerStatus> =>
  api('DELETE', `/syllabus/owner-review/lapsed/${node(id)}`)

export const getOptionalStatus = (): Promise<OptionalStatus> =>
  api('GET', '/syllabus/custom-optional')
export const saveOptionalVersion = (
  format: 'yaml' | 'json',
  text: string,
  expected_overlay_digest: string
): Promise<OptionalStatus> =>
  api('POST', '/syllabus/custom-optional/versions', { format, text, expected_overlay_digest })
export const removeOptionalVersion = (digest: string): Promise<OptionalStatus> =>
  api('DELETE', `/syllabus/custom-optional/versions/${digest}`)
export const activateOptionalVersion = (
  overlay_digest: string | null,
  expected_roster_sha256: string
): Promise<OptionalStatus> =>
  api('PUT', '/syllabus/custom-optional/active', { overlay_digest, expected_roster_sha256 })
export const rollBackOptional = (
  expected_active: string | null,
  expected_roster_sha256: string
): Promise<OptionalStatus> =>
  api('POST', '/syllabus/custom-optional/rollback', { expected_active, expected_roster_sha256 })

/** The service explains conflicts and missing items in plain words; anything else is one fixed line. */
export function ownerError(e: unknown): string {
  if (e instanceof ApiError && [404, 409, 422].includes(e.status)) {
    const detail = (e.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'Could not save this. Nothing was confirmed; open it again to check.'
}
