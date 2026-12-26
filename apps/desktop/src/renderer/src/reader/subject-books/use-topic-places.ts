import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { findPlaces, type BookPlaces, type OpenTopic } from '../../api/subject-books'

/** Pages that are only passed on the way need no search. */
const IDLE_MS = 350
const MAX_FOCUS = 3000

/** The words of the page that are in view now. Empty when the page has no text layer. */
export function useTextInView(
  textRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null>,
  ready: boolean
): string {
  const [text, setText] = useState('')
  useEffect(() => {
    const scroller = scrollRef.current
    if (!ready || !scroller) return
    let timer: ReturnType<typeof setTimeout>
    const read = (): void => {
      const view = scroller.getBoundingClientRect()
      const seen: string[] = []
      for (const span of textRef.current?.querySelectorAll('span') ?? []) {
        const box = span.getBoundingClientRect()
        if (box.height > 0 && box.bottom > view.top && box.top < view.bottom)
          seen.push(span.textContent ?? '')
      }
      setText(seen.join(' ').slice(0, MAX_FOCUS))
    }
    const later = (): void => {
      clearTimeout(timer)
      timer = setTimeout(read, IDLE_MS)
    }
    timer = setTimeout(read, 0)
    scroller.addEventListener('scroll', later, { passive: true })
    return () => {
      clearTimeout(timer)
      scroller.removeEventListener('scroll', later)
    }
  }, [textRef, scrollRef, ready])
  return ready ? text : ''
}

export type PlacesOf = {
  /** What is known for the open page. `failed` when the last look did not work. */
  known: ReadonlyMap<number, BookPlaces | 'failed'>
  /** The places of one book for what is in view now: known already, or looked up. */
  look: (bookId: number) => Promise<BookPlaces>
}

/** Looks the open topic up in the other books ahead of the click, one book after the other. */
export function useTopicPlaces(
  { document_id, page, focus }: OpenTopic,
  books: number[],
  enabled: boolean
): PlacesOf {
  const pageKey = `${document_id}:${page}`
  const key = JSON.stringify([document_id, page, focus])
  const list = books.join(',')
  const [found, setFound] = useState<{
    pageKey: string
    of: Map<number, { key: string; places: BookPlaces | 'failed' }>
  }>({ pageKey, of: new Map() })
  const waiting = useRef(new Map<string, Promise<BookPlaces>>())

  const fetchPlaces = useCallback(
    (bookId: number): Promise<BookPlaces> => {
      const id = `${bookId}:${key}`
      const running = waiting.current.get(id)
      if (running) return running
      const work = findPlaces({ document_id, page, focus }, bookId)
      waiting.current.set(id, work)
      const keep = (places: BookPlaces | 'failed'): void => {
        waiting.current.delete(id)
        setFound((old) => ({
          pageKey,
          of: new Map(old.pageKey === pageKey ? old.of : []).set(bookId, { key, places })
        }))
      }
      work.then(keep, () => keep('failed'))
      return work
    },
    [document_id, page, focus, key, pageKey]
  )

  useEffect(() => {
    if (!enabled || !list) return
    let alive = true
    const timer = setTimeout(async () => {
      for (const id of list.split(',').map(Number)) {
        if (!alive) return
        await fetchPlaces(id).catch(() => undefined)
      }
    }, IDLE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [enabled, list, fetchPlaces])

  const here = found.pageKey === pageKey ? found.of : null
  return {
    known: new Map([...(here ?? [])].map(([id, entry]) => [id, entry.places])),
    look: (bookId) => {
      const entry = here?.get(bookId)
      return entry && entry.key === key && entry.places !== 'failed'
        ? Promise.resolve(entry.places)
        : fetchPlaces(bookId)
    }
  }
}
