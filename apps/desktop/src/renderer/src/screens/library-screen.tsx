import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ApiError,
  addDocument,
  listDocuments,
  searchLibrary,
  type LibraryDocument,
  type SearchHit
} from '../api/client'
import { getBookTopics, getMissingFiles, relocateBook, type BookTopic } from '../api/library-folder'
import { EmptyState } from '../components/empty-state'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { BookTopics } from '../library/book-topics'
import { FolderImportCard } from '../library/folder-import-card'
import { RecentlyRemoved } from '../library/recently-removed'
import { RemoveBook } from '../library/remove-book'
import { SourceBudget } from '../library/source-budget'
import { useGate } from '../gate/gate-host'
import { ReaderView } from '../reader/reader-view'
import { TextOrigin } from '../reader/text-origin'
import { AnnotationManager } from '../reader/annotation-manager'
import { ScannedBookOcr } from '../reader/scanned-book-ocr'
import { BookComparison } from '../reader/book-comparison'
import { SavedLines } from '../reader/subject-books/saved-lines'
import { SubjectShelves } from '../reader/subject-books/subject-shelves'
import { lineArrival } from '../reader/subject-books/use-subject-reading'
import type { Arrival, TopicTrail } from '../reader/subject-books/topic-trail'
import type { CheckedPassage } from '../reader/checked-source'
import { useTimer } from '../timer/timer-context'
import { useLocale } from '../i18n/locale-context'
import { LIBRARY_MESSAGES, type LibraryMessageKey } from '../i18n/screens/library'
import { screenText } from '../i18n/screens/types'

// Store authored notification keys, not translated snapshots. Server text remains verbatim.
type Message = { key: LibraryMessageKey; vars?: Record<string, string | number> } | { raw: string }

function detailOr(e: unknown, fallback: LibraryMessageKey): Message {
  const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : undefined
  return typeof detail === 'string' ? { raw: detail } : { key: fallback }
}

function addError(e: unknown): Message {
  return e instanceof ApiError && e.status === 422
    ? detailOr(e, 'addErrorFallback')
    : { key: 'addErrorOffline' }
}

export function LibraryScreen(): React.JSX.Element {
  const { locale } = useLocale()
  const txt = (key: LibraryMessageKey, vars?: Record<string, string | number>): string =>
    screenText(LIBRARY_MESSAGES, locale, key, vars)
  const showMessage = (message: Message): string =>
    'raw' in message ? message.raw : txt(message.key, message.vars)
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [error, setError] = useState<Message | null>(null)
  const [notice, setNotice] = useState<Message | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [reloads, setReloads] = useState(0)
  const [missing, setMissing] = useState<number[]>([])
  const [removing, setRemoving] = useState<number | null>(null)
  const {
    readerRequest,
    clearReaderRequest,
    annotationsLocked,
    privacyRevision,
    privacyPending,
    privacyUncertain
  } = useGate()
  const topicsBlocked = privacyPending || privacyUncertain
  const topicScope = JSON.stringify([privacyRevision, topicsBlocked])
  const receiptSequence = useRef(0)
  const [roster, setRoster] = useState<{
    scope: string
    snapshot: { reload: number; rows: BookTopic[] } | null
    updates: Map<number, { sequence: number; rows: BookTopic[] }>
  }>({ scope: topicScope, snapshot: null, updates: new Map() })
  if (roster.scope !== topicScope)
    setRoster({ scope: topicScope, snapshot: null, updates: new Map() })
  const currentRoster = !topicsBlocked && roster.scope === topicScope ? roster : null
  // Per-book mutation receipts take precedence over an outstanding roster read.
  const topics = currentRoster
    ? [
        ...(currentRoster.snapshot?.rows ?? []).filter(
          (row) => !currentRoster.updates.has(row.document_id)
        ),
        ...[...currentRoster.updates.values()].flatMap((receipt) => receipt.rows)
      ]
    : []
  const { state: timer } = useTimer()
  const annotationLock = annotationsLocked || (timer.status === 'expired' && timer.kind === 'focus')
  const [manage, setManage] = useState<LibraryDocument | null>(null)
  if (annotationLock && manage) setManage(null)
  const [reader, setReader] = useState<{
    documentId: number
    page?: number
    citation?: CheckedPassage
    arrival?: Arrival
    trail?: TopicTrail
    revision: number
  } | null>(null)
  const [handledRequest, setHandledRequest] = useState<typeof readerRequest>(null)

  // Treat each navigation request separately, even if this book is already open.
  if (readerRequest && readerRequest !== handledRequest) {
    setHandledRequest(readerRequest)
    setManage(null)
    setReader({ ...readerRequest, revision: (reader?.revision ?? 0) + 1 })
  }

  useEffect(() => {
    if (readerRequest && readerRequest === handledRequest) clearReaderRequest(readerRequest)
  }, [readerRequest, handledRequest, clearReaderRequest])

  useEffect(() => {
    let alive = true
    listDocuments()
      .then((d) => alive && setDocs(d))
      .catch(() => alive && setError({ key: 'loadError' }))
    // Extras: the list of books works without them.
    getMissingFiles()
      .then((ids) => alive && setMissing(ids))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [reloads])

  useEffect(() => {
    if (topicsBlocked) return
    let alive = true
    const beforeRead = receiptSequence.current
    getBookTopics()
      .then((rows) => {
        if (alive)
          setRoster((current) =>
            current.scope === topicScope
              ? {
                  ...current,
                  snapshot: { reload: reloads, rows },
                  updates: new Map(
                    [...current.updates].filter(([, receipt]) => receipt.sequence > beforeRead)
                  )
                }
              : current
          )
      })
      .catch(() => undefined) // An unavailable roster cannot support a budget warning.
    return () => {
      alive = false
    }
  }, [topicScope, topicsBlocked, reloads])

  const addPath = useCallback(async (path: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await addDocument(path)
      if (res.duplicate) setNotice({ key: 'duplicateNotice', vars: { title: res.title } })
      else if (res.warning) setNotice({ raw: res.warning })
      else
        setNotice(
          res.page_count === null
            ? { key: 'addedNoticeUnknownPages', vars: { title: res.title, chunks: res.chunks } }
            : {
                key: 'addedNotice',
                vars: { title: res.title, pages: res.page_count, chunks: res.chunks }
              }
        )
      setReloads((n) => n + 1)
    } catch (e) {
      setError(addError(e))
    } finally {
      setBusy(false)
    }
  }, [])

  const reload = useCallback(() => setReloads((n) => n + 1), [])

  const pick = async (): Promise<void> => {
    const path = await window.jarvis.pickPdf()
    if (path) await addPath(path)
  }

  const findFile = async (doc: LibraryDocument): Promise<void> => {
    setError(null)
    setNotice(null)
    try {
      const path = await window.jarvis.pickPdf()
      if (!path) return
      await relocateBook(doc.id, path)
      setNotice({ key: 'relocatedNotice', vars: { title: doc.title } })
      reload()
    } catch (e) {
      setError(detailOr(e, 'relocateError'))
    }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    for (const file of Array.from(e.dataTransfer.files)) {
      const path = window.jarvis.pathForFile(file)
      if (path) await addPath(path)
    }
  }

  const runSearch = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!query.trim()) return setHits(null)
    try {
      setHits(await searchLibrary(query))
    } catch {
      setError({ key: 'searchFailed' })
    }
  }

  const titleOf = (id: number): string => docs?.find((d) => d.id === id)?.title ?? `Document ${id}`

  if (reader)
    return (
      <ReaderView
        key={reader.revision}
        documentId={reader.documentId}
        initialPage={reader.page}
        initialCitation={reader.citation}
        arrival={reader.arrival}
        trail={reader.trail}
        onOpenBook={(documentId, arrival, trail) =>
          setReader({
            documentId,
            page: arrival?.page,
            arrival,
            trail,
            revision: reader.revision + 1
          })
        }
        onBack={() => setReader(null)}
      />
    )

  if (manage && !annotationLock)
    return (
      <AnnotationManager
        key={manage.id}
        documentId={manage.id}
        title={manage.title}
        onBack={() => setManage(null)}
      />
    )

  return (
    <section
      className="flex max-w-3xl flex-col gap-6"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 wrap-anywhere">
          <h1 className="text-3xl font-semibold tracking-tight">{txt('heading')}</h1>
          <p className="mt-1 text-muted">{txt('description')}</p>
        </div>
        {docs && docs.length > 0 && (
          <Button variant="primary" onClick={pick} disabled={busy}>
            {txt('addPdf')}
          </Button>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-danger p-3 text-sm text-danger wrap-anywhere"
        >
          {showMessage(error)}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-line p-3 text-sm wrap-anywhere">
          {showMessage(notice)}
        </p>
      )}

      {docs && docs.length === 0 && (
        <EmptyState
          title={txt('emptyTitle')}
          body={`${txt('emptyBody')} ${txt('dropHint')}`}
          action={
            <Button variant="primary" onClick={pick} disabled={busy}>
              {txt('addPdf')}
            </Button>
          }
        />
      )}

      {docs && docs.length > 0 && (
        <>
          <form onSubmit={runSearch} role="search">
            <input
              type="search"
              aria-label={txt('searchAria')}
              placeholder={txt('searchPlaceholder')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-sm"
            />
          </form>

          {docs.length >= 2 && !annotationLock && <SubjectShelves docs={docs} />}
          {!annotationLock && (
            <SavedLines
              onOpen={(line) => {
                const arrival = lineArrival(line)
                setReader({
                  documentId: line.document_id,
                  page: line.page,
                  arrival,
                  revision: 0
                })
              }}
            />
          )}

          {docs.length >= 2 && !annotationLock && (
            <BookComparison
              docs={docs}
              onOpen={(citation) =>
                setReader({
                  documentId: citation.document_id,
                  page: citation.page,
                  citation,
                  revision: 0
                })
              }
            />
          )}

          {hits && (
            <Card>
              <h2 className="mb-2 text-xl font-semibold">
                {hits.length === 0 ? txt('noMatches') : txt('matchesCount', { count: hits.length })}
              </h2>
              <ul className="flex flex-col gap-3">
                {hits.map((h) => (
                  <li key={h.id} className="border-b border-line pb-3 last:border-0">
                    <div className="text-xs text-muted">
                      <span data-testid="hit-doc">{titleOf(h.document_id)}</span> ·{' '}
                      {txt('pageMeta', { page: h.page })}
                      <TextOrigin chunk={h} />
                    </div>
                    <p className="text-sm">{h.text}</p>
                    <Button
                      variant="ghost"
                      aria-label={txt('openPageAria', {
                        title: titleOf(h.document_id),
                        page: h.page
                      })}
                      onClick={() =>
                        setReader({ documentId: h.document_id, page: h.page, revision: 0 })
                      }
                    >
                      {txt('openThisPage')}
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {currentRoster?.snapshot?.reload === reloads && (
            <SourceBudget documents={docs} topics={topics} />
          )}

          <Card>
            <ul aria-label={txt('documentsAria')} className="flex flex-col">
              {docs.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-baseline justify-between gap-4 border-b border-line py-3 last:border-0"
                >
                  <button
                    type="button"
                    aria-label={txt('openDocAria', { title: d.title })}
                    onClick={() => setReader({ documentId: d.id, revision: 0 })}
                    className="min-w-0 max-w-full wrap-anywhere text-left font-semibold underline-offset-4 hover:underline"
                  >
                    {d.title}
                  </button>
                  {!annotationLock && (
                    <Button
                      variant="ghost"
                      aria-label={txt('manageHighlightsAria', { title: d.title })}
                      onClick={() => setManage(d)}
                    >
                      {txt('manageHighlights')}
                    </Button>
                  )}
                  {!annotationLock && (
                    <Button
                      variant="ghost"
                      aria-label={txt('removeAria', { title: d.title })}
                      onClick={() => setRemoving(d.id)}
                    >
                      {txt('removeButton')}
                    </Button>
                  )}
                  <span className="text-sm text-muted">
                    {d.page_count === null
                      ? txt('docMetaUnknownPages', { chunks: d.chunks })
                      : txt('docMeta', { pages: d.page_count, chunks: d.chunks })}
                    {d.scanned && (
                      <span className="ml-2 rounded border border-warning px-1.5 text-xs text-warning">
                        {d.chunks > 0 ? txt('scannedOcr') : txt('scannedReadOnly')}
                      </span>
                    )}
                  </span>
                  {d.scanned && <ScannedBookOcr document={d} onChanged={reload} />}
                  {missing.includes(d.id) && (
                    <div className="flex w-full flex-wrap items-center gap-3 text-sm">
                      <span className="text-warning">{txt('missingWarning')}</span>
                      <Button
                        aria-label={txt('findFileAria', { title: d.title })}
                        onClick={() => void findFile(d)}
                      >
                        {txt('findFile')}
                      </Button>
                    </div>
                  )}
                  {!topicsBlocked && (
                    <BookTopics
                      key={topicScope}
                      book={d}
                      topics={topics.filter((t) => t.document_id === d.id)}
                      onChange={(id, rows) => {
                        const sequence = ++receiptSequence.current
                        setRoster((current) =>
                          current.scope === topicScope
                            ? {
                                ...current,
                                updates: new Map(current.updates).set(id, { sequence, rows })
                              }
                            : current
                        )
                      }}
                    />
                  )}
                  {removing === d.id && !annotationLock && (
                    <RemoveBook
                      book={d}
                      onCancel={() => setRemoving(null)}
                      onDone={() => {
                        setRemoving(null)
                        setHits(null)
                        setNotice({ key: 'removedNotice', vars: { title: d.title } })
                        reload()
                      }}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}

      {docs && <FolderImportCard onChanged={reload} />}
      {docs && <RecentlyRemoved onChanged={reload} />}
    </section>
  )
}
