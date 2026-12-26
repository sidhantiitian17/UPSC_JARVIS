import type { components } from '@jarvis/shared'
import { ApiError, api } from './client'

type Schemas = components['schemas']
export type Shelf = Schemas['Shelf']
export type BookPlaces = Schemas['BookPlaces']
export type TopicPlace = Schemas['TopicPlace']
export type SubjectAnswer = Schemas['SubjectAnswer']
export type AnswerPoint = Schemas['AnswerPoint']
export type ReaderLine = Schemas['ReaderLine']
export type LineKind = ReaderLine['kind']

const root = '/subject-books'

export const getShelves = (): Promise<Shelf[]> => api('GET', root)
export const saveShelf = (
  id: number | null,
  body: { name: string; document_ids: number[] }
): Promise<Shelf[]> => (id === null ? api('POST', root, body) : api('PUT', `${root}/${id}`, body))
export const deleteShelf = (id: number): Promise<Shelf[]> => api('DELETE', `${root}/${id}`)

export type OpenTopic = { document_id: number; page: number; focus: string }
export const findPlaces = (topic: OpenTopic, book_id: number): Promise<BookPlaces> =>
  api('POST', `${root}/places`, { ...topic, book_id })
export const askBooks = (
  body: OpenTopic & { line: string; question: string; book_ids: number[] }
): Promise<SubjectAnswer> => api('POST', `${root}/ask`, body)

/** A nudge before the answer: a question back, or a line of a book with its new words left blank. */
export const lineHint = (question: string): Promise<Schemas['DoubtHint']> =>
  api('POST', '/doubt/hint', { question: question.slice(0, 500) })

export const getLines = (): Promise<ReaderLine[]> => api('GET', `${root}/lines`)
export const addLine = (body: {
  document_id: number
  book_sha256: string
  page: number
  quote: string
  occurrence: number
  kind: LineKind
  question: string
  answer: AnswerPoint[]
}): Promise<ReaderLine> => api('POST', `${root}/lines`, body)
export const markLine = (line: ReaderLine, done: boolean): Promise<ReaderLine> =>
  api('PUT', `${root}/lines/${line.id}`, { version: line.version, done })
export const deleteLine = (line: ReaderLine): Promise<ReaderLine[]> =>
  api('DELETE', `${root}/lines/${line.id}`, { version: line.version })

/** The service's own reason when it gave one. */
export function reasonOr(error: unknown, fallback: string): string {
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? detail : fallback
}
