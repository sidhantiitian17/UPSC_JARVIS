import { useCallback, useEffect, useState } from 'react'
import {
  ApiError,
  addDocument,
  listDocuments,
  searchLibrary,
  type LibraryDocument,
  type SearchHit
} from '../api/client'
import {
  getBookTopics,
  getMissingFiles,
  reason,
  relocateBook,
  type BookTopic
} from '../api/library-folder'
import { EmptyState } from '../components/empty-state'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { SCREEN_META } from '../screens'
import { BookTopics } from '../library/book-topics'
import { FolderImportCard } from '../library/folder-import-card'
import { RemoveBook } from '../library/remove-book'
import { useGate } from '../gate/gate-host'
import { ReaderView } from '../reader/reader-view'
import { TextOrigin } from '../reader/text-origin'
import { AnnotationManager } from '../reader/annotation-manager'
import { ScannedBookOcr } from '../reader/scanned-book-ocr'
import { BookComparison } from '../reader/book-comparison'
import type { CheckedPassage } from '../reader/checked-source'
import { useTimer } from '../timer/timer-context'

function addError(e: unknown): string {
  if (e instanceof ApiError && e.status === 422) {
    return (e.body as { detail?: string } | null)?.detail ?? 'That file could not be added.'
  }
  return 'Could not add the file. Is the local service running?'
}

export function LibraryScreen(): React.JSX.Element {
  const m = SCREEN_META.study
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [reloads, setReloads] = useState(0)
  const [missing, setMissing] = useState<number[]>([])
  const [topics, setTopics] = useState<BookTopic[]>([])
  const [removing, setRemoving] = useState<number | null>(null)
  const { readerRequest, clearReaderRequest, annotationsLocked } = useGate()
  const { state: timer } = useTimer()
  const annotationLock = annotationsLocked || (timer.status === 'expired' && timer.kind === 'focus')
  const [manage, setManage] = useState<LibraryDocument | null>(null)
  if (annotationLock && manage) setManage(null)
  const [reader, setReader] = useState<{
    documentId: number
    page?: number
    citation?: CheckedPassage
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
      .catch(() => alive && setError('Could not load the library. Is the local service running?'))
    // Extras: the list of books works without them.
    getMissingFiles()
      .then((ids) => alive && setMissing(ids))
      .catch(() => undefined)
    getBookTopics()
      .then((all) => alive && setTopics(all))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [reloads])

  const addPath = useCallback(async (path: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await addDocument(path)
      if (res.duplicate) setNotice(`“${res.title}” is already in your library.`)
      else if (res.warning) setNotice(res.warning)
      else setNotice(`Added “${res.title}” (${res.page_count} pages, ${res.chunks} chunks).`)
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
      setNotice(`“${doc.title}” now opens from its new place.`)
      reload()
    } catch (e) {
      setError(reason(e, 'Could not use that file. Nothing was changed.'))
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
      setError('Search failed. Is the local service running?')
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
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{m.label}</h1>
          <p className="mt-1 text-muted">{m.description}</p>
        </div>
        {docs && docs.length > 0 && (
          <Button variant="primary" onClick={pick} disabled={busy}>
            Add PDF
          </Button>
        )}
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-line p-3 text-sm">
          {notice}
        </p>
      )}

      {docs && docs.length === 0 && (
        <EmptyState
          title={m.emptyTitle}
          body={`${m.emptyBody} You can also drop a PDF anywhere on this screen.`}
          action={
            <Button variant="primary" onClick={pick} disabled={busy}>
              Add PDF
            </Button>
          }
        />
      )}

      {docs && docs.length > 0 && (
        <>
          <form onSubmit={runSearch} role="search">
            <input
              type="search"
              aria-label="Search library"
              placeholder="Search all your books…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-line bg-app-bg px-3 text-sm"
            />
          </form>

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
                {hits.length === 0 ? 'No matches' : `${hits.length} matches`}
              </h2>
              <ul className="flex flex-col gap-3">
                {hits.map((h) => (
                  <li key={h.id} className="border-b border-line pb-3 last:border-0">
                    <div className="text-xs text-muted">
                      <span data-testid="hit-doc">{titleOf(h.document_id)}</span> · page {h.page}
                      <TextOrigin chunk={h} />
                    </div>
                    <p className="text-sm">{h.text}</p>
                    <Button
                      variant="ghost"
                      aria-label={`Open ${titleOf(h.document_id)} at page ${h.page}`}
                      onClick={() =>
                        setReader({ documentId: h.document_id, page: h.page, revision: 0 })
                      }
                    >
                      Open this page
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <ul aria-label="Documents" className="flex flex-col">
              {docs.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-baseline justify-between gap-4 border-b border-line py-3 last:border-0"
                >
                  <button
                    type="button"
                    aria-label={`Open ${d.title}`}
                    onClick={() => setReader({ documentId: d.id, revision: 0 })}
                    className="text-left font-semibold underline-offset-4 hover:underline"
                  >
                    {d.title}
                  </button>
                  {!annotationLock && (
                    <Button
                      variant="ghost"
                      aria-label={`Manage highlights for ${d.title}`}
                      onClick={() => setManage(d)}
                    >
                      Manage highlights
                    </Button>
                  )}
                  {!annotationLock && (
                    <Button
                      variant="ghost"
                      aria-label={`Remove ${d.title}`}
                      onClick={() => setRemoving(d.id)}
                    >
                      Remove…
                    </Button>
                  )}
                  <span className="text-sm text-muted">
                    {d.page_count} pages · {d.chunks} chunks
                    {d.scanned && (
                      <span className="ml-2 rounded border border-warning px-1.5 text-xs text-warning">
                        {d.chunks > 0 ? 'Scanned · OCR text' : 'Scanned · reading only'}
                      </span>
                    )}
                  </span>
                  {d.scanned && <ScannedBookOcr document={d} onChanged={reload} />}
                  {missing.includes(d.id) && (
                    <div className="flex w-full flex-wrap items-center gap-3 text-sm">
                      <span className="text-warning">
                        The PDF is not at its saved place. Your notes and cards are safe.
                      </span>
                      <Button
                        aria-label={`Find file for ${d.title}`}
                        onClick={() => void findFile(d)}
                      >
                        Find file
                      </Button>
                    </div>
                  )}
                  <BookTopics
                    book={d}
                    topics={topics.filter((t) => t.document_id === d.id)}
                    onChange={(id, next) =>
                      setTopics((all) => [...all.filter((t) => t.document_id !== id), ...next])
                    }
                  />
                  {removing === d.id && !annotationLock && (
                    <RemoveBook
                      book={d}
                      onCancel={() => setRemoving(null)}
                      onDone={() => {
                        setRemoving(null)
                        setHits(null)
                        setNotice(`Removed “${d.title}”. The PDF file is still on your PC.`)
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
    </section>
  )
}
