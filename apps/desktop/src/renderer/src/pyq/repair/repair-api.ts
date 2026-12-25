import { featureRequests, type components } from '@jarvis/shared'
import { ApiError, api } from '../../api/client'

type Schemas = components['schemas']
export type RepairKind = keyof Schemas['RepairCounts']
export type RepairQueue = Schemas['RepairQueueOut']
export type AnswerKeyInput = Schemas['AnswerKeyIn']
export type AnswerKeyPreview = Schemas['AnswerKeyPreviewOut']
export type AppliedKey = Schemas['AnswerKeyAppliedOut']

export const getRepairQueue = (kind: RepairKind, after?: string): Promise<RepairQueue> =>
  api('GET', `/pyq/repair-queue?kind=${kind}${after ? `&after=${encodeURIComponent(after)}` : ''}`)
export const saveRepair = (
  id: string,
  stem: string,
  options: string[]
): Promise<Schemas['PyqOut']> =>
  api('PUT', `/pyq/repair-queue/${encodeURIComponent(id)}`, { stem, options, compared: true })
export const rereadBooklet = (year: number, paper: string): Promise<Schemas['RereadOut']> => {
  if (paper !== 'gs-paper-1' && paper !== 'csat') throw new Error('Unsupported paper')
  const request = featureRequests.recover({ year, paper })
  return api(request.method, request.path, request.body)
}

export const listAnswerKeys = (): Promise<AppliedKey[]> => api('GET', '/pyq/answer-keys')
export const previewAnswerKey = (key: AnswerKeyInput): Promise<AnswerKeyPreview> =>
  api('POST', '/pyq/answer-keys/preview', key)
export const applyAnswerKey = (key: AnswerKeyInput, token: string): Promise<{ changed: number }> =>
  api('POST', '/pyq/answer-keys/apply', { ...key, token, series_ok: true, order_ok: true })
export const removeAnswerKey = (year: number, paper: string): Promise<{ changed: number }> =>
  api('DELETE', `/pyq/answer-keys/${year}/${paper}`)

export function explain(e: unknown, fallback: string): string {
  const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? detail : fallback
}

export const paperName = (paper: string): string => (paper === 'csat' ? 'CSAT' : 'GS-I')
