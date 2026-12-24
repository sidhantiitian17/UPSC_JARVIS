import type { components } from '@jarvis/shared'
import { api } from './client'

type Schemas = components['schemas']
export type IntentionSnapshot = Schemas['IntentionSnapshot']
export const readIntention = (): Promise<IntentionSnapshot> => api('GET', '/planner/intention')
export const saveIntention = (request: Schemas['SaveIntention']): Promise<IntentionSnapshot> =>
  api('PUT', '/planner/intention', request)
export const clearIntention = (request: Schemas['ClearIntention']): Promise<IntentionSnapshot> =>
  api('POST', '/planner/intention/clear', request)
