import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'

type Schemas = components['schemas']
export type TopicLink = Schemas['TopicLink']
export type TopicLinks = Schemas['TopicLinks']
export type LinkDecision = Schemas['TopicLinkIn']['decision']

export const getLinks = (): Promise<TopicLinks> => api('GET', '/foundations/links')
/** `topic` needs `node` first. Answers with every link as it is now. */
export const decideLink = (
  topic: string,
  node: string,
  decision: LinkDecision
): Promise<TopicLinks> => api('POST', '/foundations/links', { topic, node, decision })

export function problem(error: unknown): string {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : 0
  return typeof detail === 'string'
    ? detail
    : 'That did not work. Check that the local service is running, then try again.'
}
