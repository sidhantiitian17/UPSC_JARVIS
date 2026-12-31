import type { components } from '@jarvis/shared'
import { api, ApiError } from './client'

type Schemas = components['schemas']
export type FolderImport = Schemas['IngestOut']
export type DriveConnect = Schemas['DriveConnectOut']
export type BookTopic = Schemas['BookTopic']
export type RemovalPreview = Schemas['RemovalPreview']
export type RecentlyRemovedBook = Schemas['RecentlyRemoved']
type TopicAction = Schemas['TopicDecision']['action']

const book = (id: number): string => `/library/documents/${id}`

export const getFolderImport = (): Promise<FolderImport> => api('GET', '/library/ingest')
export const setFolderImport = (enabled: boolean): Promise<FolderImport> =>
  api('PUT', '/library/ingest', { enabled })
export const checkFolder = (retry_failed: boolean): Promise<FolderImport> =>
  api('POST', '/library/ingest/check', { retry_failed })

/** Connect a local synced Drive folder (no Google sign-in in Jarvis). */
export const getDriveConnect = (): Promise<DriveConnect> => api('GET', '/library/drive-connect')
export const connectDriveFolder = (folder: string): Promise<DriveConnect> =>
  api('POST', '/library/drive-connect', { folder })

export const getMissingFiles = (): Promise<number[]> => api('GET', '/library/missing-files')
export const relocateBook = (id: number, path: string): Promise<Schemas['BookFile']> =>
  api('POST', `${book(id)}/relocate`, { path })

export const getRemoval = (id: number): Promise<RemovalPreview> => api('GET', `${book(id)}/removal`)
export const removeBook = (id: number, revision: string): Promise<Schemas['BookRemoved']> =>
  api('DELETE', book(id), { revision, confirmed: true })

export const getRecentlyRemoved = (): Promise<RecentlyRemovedBook[]> =>
  api('GET', '/library/recently-removed')
export const restoreRecentlyRemoved = (sha256: string): Promise<Schemas['BookRestored']> =>
  api('POST', `/library/recently-removed/${sha256}/restore`, { confirmed: true })
export const forgetRecentlyRemoved = (sha256: string): Promise<Schemas['BookRemoved']> =>
  api('DELETE', `/library/recently-removed/${sha256}`, { confirmed: true })

export const getBookTopics = (): Promise<BookTopic[]> => api('GET', '/library/topics')
export const decideTopic = (
  id: number,
  node_id: string,
  action: TopicAction
): Promise<BookTopic[]> => api('POST', `${book(id)}/topics`, { node_id, action })
export const suggestTopics = (id: number): Promise<BookTopic[]> =>
  api('POST', `${book(id)}/topics/suggest`)

export const getFirstRun = (): Promise<Schemas['FirstRun']> => api('GET', '/first-run')
export const saveFirstRun = (body: Schemas['FirstRunIn']): Promise<Schemas['FirstRun']> =>
  api('PUT', '/first-run', body)

/** The service's own reason when it gave one. */
export function reason(e: unknown, fallback: string): string {
  const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : undefined
  return typeof detail === 'string' ? detail : fallback
}
