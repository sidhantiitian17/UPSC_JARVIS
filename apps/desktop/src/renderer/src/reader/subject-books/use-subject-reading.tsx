import { useEffect, useMemo, useState, type ReactNode, type RefObject } from 'react'
import { getShelves, type OpenTopic, type ReaderLine, type Shelf } from '../../api/subject-books'
import { Button } from '../../components/ui/button'
import { useSubjectText } from '../../i18n/screens/subject-books'
import type { PickedText } from '../text-marks'
import { BookSwitcher } from './book-switcher'
import { LineActions, LineList, LineSigns } from './line-marks'
import { SubjectAsk, type AskRequest } from './subject-ask'
import {
  follow,
  placeLeft,
  type Arrival,
  type AskedBooks,
  type OpenBook,
  type TopicTrail,
  type Zoom
} from './topic-trail'
import { useArrival } from './use-arrival'
import { useReaderLines, type NewLine } from './use-reader-lines'
import { useTextInView, useTopicPlaces } from './use-topic-places'

const NO_TRAIL: TopicTrail = new Map()

type Reading = {
  documentId: number
  page: number
  zoom: Zoom
  /** The page on screen is finished: canvas and text layer. */
  ready: boolean
  /** Time is up, or a recall gate is open. Nothing of any book may be shown. */
  closed: boolean
  /** The exact edition on screen, when lines of it can be marked. */
  sha256: string | undefined
  arrival: Arrival | undefined
  trail: TopicTrail | undefined
  /** Without it the other books cannot be opened from here. */
  onOpenBook: OpenBook | undefined
  goTo: (page: number) => void
  scrollRef: RefObject<HTMLDivElement | null>
  stageRef: RefObject<HTMLDivElement | null>
  textRef: RefObject<HTMLDivElement | null>
}

/** Everything the reader shows for the other books of the subject and for single lines. */
export function useSubjectReading({
  documentId,
  page,
  zoom,
  ready,
  closed,
  sha256,
  arrival,
  trail = NO_TRAIL,
  onOpenBook,
  goTo,
  scrollRef,
  stageRef,
  textRef
}: Reading): {
  switcher: ReactNode
  answer: ReactNode
  lineActions: (picked: PickedText, note: string, done: () => void) => ReactNode
  lineList: ReactNode
  signs: ReactNode
} {
  const txt = useSubjectText()
  const [shelves, setShelves] = useState<Shelf[] | null>(null)
  const [asking, setAsking] = useState<{
    request: AskRequest
    topic?: OpenTopic
    n: number
  } | null>(arrival?.asked ? { request: arrival.asked, n: 0 } : null)
  const [kept, setKept] = useState<AskedBooks | undefined>(arrival?.asked)
  const [place, setPlace] = useState(0)
  const [askedLine, setAskedLine] = useState<(PickedText & { page: number }) | null>(null)
  const saved = useReaderLines()
  const bringIntoView = useArrival(arrival, page, ready, { scrollRef, stageRef, textRef })
  const focus = useTextInView(textRef, scrollRef, ready && !closed)
  const others = useMemo(() => {
    const mine = (shelves ?? []).filter((s) => s.books.some((b) => b.document_id === documentId))
    const all = mine.flatMap((s) => s.books).filter((b) => b.document_id !== documentId)
    return [...new Map(all.map((b) => [b.document_id, b])).values()]
  }, [shelves, documentId])
  const withText = others.filter((b) => b.has_text).map((b) => b.document_id)
  const topic = { document_id: documentId, page, focus }
  const { known, look } = useTopicPlaces(topic, withText, ready && !closed && !!onOpenBook)
  const here = useMemo(
    () => saved.lines.filter((line) => line.document_id === documentId),
    [saved.lines, documentId]
  )
  const onPage = useMemo(() => here.filter((line) => line.page === page), [here, page])

  useEffect(() => {
    let alive = true
    getShelves()
      .then((found) => alive && setShelves(found))
      .catch(() => undefined) // Reading goes on without the list of books.
    return () => {
      alive = false
    }
  }, [])

  const openAt = (id: number, to: Arrival): void => {
    if (id === documentId) {
      goTo(to.page)
      bringIntoView(to)
      return
    }
    const left = { documentId, page, zoom, scrollTop: scrollRef.current?.scrollTop }
    onOpenBook?.(id, to, follow(trail, left, { documentId: id, page: to.page }))
  }
  const left = (id: number): Arrival | undefined => placeLeft(trail, { documentId, page }, id)
  const choose = async (id: number): Promise<void> => {
    const back = left(id)
    if (back) return openAt(id, back)
    const { places } = await look(id).catch(() => ({ places: [] }))
    if (places[0]) openAt(id, { page: places[0].page, words: places[0].paragraph, places })
  }

  const places = arrival?.places ?? []
  const atPlace = places.length > 1 && Math.abs(places[place].page - page) <= 1
  const ask = (request: AskRequest): void => {
    setKept(undefined)
    // The question stays about the page it was asked on.
    setAsking((old) => ({ request, topic, n: (old?.n ?? 0) + 1 }))
  }
  const save = async (line: NewLine, done: () => void): Promise<void> => {
    if (sha256 && (await saved.add({ documentId, sha256 }, line))) done()
  }

  return {
    switcher: onOpenBook && shelves && (
      <>
        {atPlace && (
          <Button
            disabled={closed}
            onClick={() => {
              const n = (place + 1) % places.length
              setPlace(n)
              openAt(documentId, { page: places[n].page, words: places[n].paragraph })
            }}
          >
            {txt('nextPlace', { n: place + 1, total: places.length })}
          </Button>
        )}
        <BookSwitcher
          documentId={documentId}
          shelves={shelves}
          known={known}
          left={left}
          disabled={closed}
          onChoose={(id) => void choose(id)}
          onOpenLast={(id) => onOpenBook(id, undefined, NO_TRAIL)}
          onAsk={() => {
            setAskedLine(null)
            ask({ line: '', question: '' })
          }}
          onShelves={setShelves}
        />
      </>
    ),
    answer: asking && !closed && (
      <SubjectAsk
        key={asking.n}
        topic={asking.topic ?? topic}
        books={others.map((b) => b.document_id)}
        request={asking.request}
        kept={kept}
        onOpen={(id, to, words, asked) => openAt(id, { page: to, words, asked })}
        onKeepDoubt={
          askedLine && sha256
            ? (asked) =>
                void save(
                  {
                    kind: 'doubt',
                    question: asked.question,
                    answer: asked.answer.points,
                    ...askedLine
                  },
                  () => setAsking(null)
                )
            : undefined
        }
        onClose={() => setAsking(null)}
      />
    ),
    lineActions: (picked, note, done) => (
      <LineActions
        picked={picked}
        onSave={(kind) => void save({ page, kind, question: note, ...picked }, done)}
        onAsk={() => {
          setAskedLine({ ...picked, page })
          ask({ line: picked.quote, question: note })
          done()
        }}
      />
    ),
    lineList: !closed && (here.length > 0 || saved.message) && (
      <div className="shrink-0 text-sm">
        {saved.message && <p role="status">{saved.message}</p>}
        {here.length > 0 && (
          <details>
            <summary className="cursor-pointer text-muted">
              {txt('linesHere', { n: here.length })}
            </summary>
            <div className="mt-1 max-h-56 overflow-auto">
              <LineList
                api={saved}
                lines={here}
                onOpen={(line: ReaderLine) => openAt(documentId, lineArrival(line))}
              />
            </div>
          </details>
        )}
      </div>
    ),
    signs: ready && !closed && onPage.length > 0 && (
      <LineSigns lines={onPage} textRef={textRef} stageRef={stageRef} />
    )
  }
}

export const lineArrival = (line: ReaderLine): Arrival => ({
  page: line.page,
  words: line.quote,
  occurrence: line.occurrence
})
