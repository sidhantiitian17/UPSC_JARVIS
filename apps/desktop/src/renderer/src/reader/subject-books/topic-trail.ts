import type { SubjectAnswer, TopicPlace } from '../../api/subject-books'

export type Zoom = 'fit' | number
/** A place the owner left, so that coming back shows the same lines. */
export type LeftPlace = { page: number; scrollTop?: number; zoom?: Zoom | null }

/** Where each book stands on the topic being read. It starts again when the reading moves on. */
export type TopicTrail = ReadonlyMap<number, LeftPlace>

export type AskedBooks = { line: string; question: string; answer: SubjectAnswer }

/** What to show when a book opens at a chosen place rather than where it was last read. */
export type Arrival = LeftPlace & {
  /** Words to bring into view, and which of their occurrences on the page. */
  words?: string
  occurrence?: number
  /** All places found for the topic; the first one is this one. */
  places?: TopicPlace[]
  /** The answer whose source is being opened stays on screen. */
  asked?: AskedBooks
}

/** Without an arrival the book opens where it was last read. */
export type OpenBook = (documentId: number, arrival: Arrival | undefined, trail: TopicTrail) => void

/** A page turn or two still belongs to the topic. */
const NEAR = 1

const sameTopic = (trail: TopicTrail, documentId: number, page: number): boolean => {
  const here = trail.get(documentId)
  return !!here && Math.abs(here.page - page) <= NEAR
}

/** The place left in another book, while the open book still shows the topic it was left for. */
export function placeLeft(
  trail: TopicTrail,
  open: { documentId: number; page: number },
  other: number
): LeftPlace | undefined {
  return sameTopic(trail, open.documentId, open.page) ? trail.get(other) : undefined
}

/** The trail after going from the open book to a page of another one. */
export function follow(
  trail: TopicTrail,
  left: LeftPlace & { documentId: number },
  to: { documentId: number; page: number }
): TopicTrail {
  const next = new Map(sameTopic(trail, left.documentId, left.page) ? trail : [])
  next.set(left.documentId, { page: left.page, scrollTop: left.scrollTop, zoom: left.zoom })
  if (next.get(to.documentId)?.page !== to.page) next.set(to.documentId, { page: to.page })
  return next
}
