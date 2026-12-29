import { useEffect, useRef, useState } from 'react'
import {
  ApiError,
  cancelSession,
  getActiveSession,
  getSyllabusTree,
  listChunks,
  setSessionTags,
  startSession,
  type ChunkInfo,
  type StudySession,
  type SyllabusNode
} from '../api/client'
import { useLocale } from '../i18n/locale-context'
import { READER_MESSAGES, type ReaderMessageKey } from '../i18n/screens/reader'
import { screenText } from '../i18n/screens/types'
import { Button } from '../components/ui/button'
import { petEvent } from '../lib/pet'
import { LateNightNotice } from '../timer/late-night-notice'
import { useTimer } from '../timer/timer-context'
import { finishSession, pauseLog } from '../study-log/session-api'
import { qualityLabel, qualityReason } from '../study-log/quality-text'
import { AnnotationPanel } from './annotation-panel'
import { SourceAnswerPanel } from './source-answer-panel'
import { StudyCardPanel } from './study-card-panel'
import { TextOrigin } from './text-origin'
import { PyqRelevancePanel } from './pyq-relevance-panel'

type BookmarkError = { detail?: string }
type ParagraphError =
  { kind: 'differentPage' } | { kind: 'paragraphFailure'; problem: BookmarkError }

function messageOf(e: unknown): BookmarkError {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return { detail: d }
    if (d && typeof d === 'object' && 'message' in d)
      return { detail: String((d as { message: unknown }).message) }
  }
  return {}
}

function leaves(nodes: SyllabusNode[]): SyllabusNode[] {
  return nodes.flatMap((n) => (n.children.length ? leaves(n.children) : [n]))
}

const snippet = (t: string): string => (t.length > 140 ? `${t.slice(0, 140)}…` : t)

type Props = {
  documentId: number
  page: number
  loadedBookSha256?: string
  /** a scanned book without indexed text: nothing here can be bookmarked or credited */
  readingOnly?: boolean
  /** focused seconds from the timer, sent with the end bookmark */
  annotationsLocked?: boolean
  focusedSeconds?: number
  /** the focus block has expired, so the reader can no longer turn pages */
  timeUp?: boolean
  onStarted?: () => void
  onEnded?: (session: StudySession) => void
  onCancelled?: () => void
  /** true when a session of this document is running (also after an app restart) */
  onActive?: (running: boolean) => void
}

/** Start/end bookmarks for the current page's chunks, plus the saved-session summary. */
export function BookmarkPanel({
  documentId,
  page,
  loadedBookSha256,
  readingOnly = false,
  focusedSeconds,
  annotationsLocked = false,
  timeUp = false,
  onStarted,
  onEnded,
  onCancelled,
  onActive
}: Props): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: ReaderMessageKey, vars?: Record<string, number | string>): string =>
    screenText(READER_MESSAGES, locale, key, vars)
  const errorText = (error: BookmarkError): string => error.detail ?? copy('localProblem')
  const [chunkResult, setChunkResult] = useState<
    | { key: string; chunks: ChunkInfo[]; error?: never }
    | { key: string; error: ParagraphError; chunks?: never }
    | null
  >(null)
  const { state: timer, stop: stopTimer } = useTimer()
  const [pageReloads, setPageReloads] = useState(0)
  const [saving, setSaving] = useState(false)
  const pendingWrite = useRef(false)
  const [active, setActive] = useState<StudySession | null>(null)
  const [saved, setSaved] = useState<StudySession | null>(null)
  const [error, setError] = useState<BookmarkError | null>(null)
  const [nodes, setNodes] = useState<SyllabusNode[]>([])
  const [pick, setPick] = useState('')
  const [annotation, setAnnotation] = useState<{ key: string; chunkId: number } | null>(null)
  const [ask, setAsk] = useState<{ key: string; chunkId: number } | null>(null)
  const [practice, setPractice] = useState<{ key: string; chunkId: number } | null>(null)
  const [related, setRelated] = useState<{ key: string; chunkId: number } | null>(null)

  useEffect(() => {
    let alive = true
    getActiveSession()
      .then((s) => {
        if (!alive) return
        setActive(s)
        if (s && s.document_id === documentId) onActive?.(true)
        // A focus timer restored without its session would keep the reader locked.
        if (!s && timer.status !== 'idle' && timer.kind === 'focus') stopTimer()
      })
      .catch((e) => alive && setError(messageOf(e)))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load the running session once per document
  }, [documentId])

  const key = `${documentId}:${page}:${pageReloads}`
  const [previousPageKey, setPreviousPageKey] = useState(key)
  if (previousPageKey !== key) {
    setPreviousPageKey(key)
    setAsk(null)
    setAnnotation(null)
    setPractice(null)
    setRelated(null)
  }
  if (annotationsLocked && annotation) setAnnotation(null)
  if (annotationsLocked && practice) setPractice(null)
  if ((annotationsLocked || !loadedBookSha256) && related) setRelated(null)
  const visible = chunkResult?.key === key ? chunkResult : null
  const chunks = visible?.chunks
  useEffect(() => {
    let alive = true
    listChunks(documentId, page)
      .then((chunks) => {
        if (!alive) return
        if (chunks.some((chunk) => chunk.page !== page)) {
          setChunkResult({
            key,
            error: { kind: 'differentPage' }
          })
        } else {
          setChunkResult({ key, chunks })
        }
      })
      .catch((e) => {
        if (alive)
          setChunkResult({ key, error: { kind: 'paragraphFailure', problem: messageOf(e) } })
      })
    return () => {
      alive = false
    }
  }, [documentId, page, key])

  useEffect(() => {
    if (!saved?.needs_tagging) return
    let alive = true
    getSyllabusTree()
      .then((t) => alive && setNodes(leaves(t)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [saved?.needs_tagging, saved?.id])

  // Paging is locked once time is up. If this page offers no end bookmark (an image-only page, or one
  // before the start), find the last page of the session that does, so the time is not lost.
  const [fallback, setFallback] = useState<{ key: string; chunks: ChunkInfo[] } | null>(null)
  const startPage = active?.document_id === documentId ? active.start?.page : undefined
  const startOrdinal = active?.start?.ordinal ?? 0
  const needsFallback =
    timeUp &&
    startPage !== undefined &&
    !!chunks &&
    !chunks.some((c) => c.page > startPage || (c.page === startPage && c.ordinal >= startOrdinal))
  const fallbackKey = `${documentId}:${page}:${startPage}`
  useEffect(() => {
    if (!needsFallback || startPage === undefined) return
    let alive = true
    ;(async () => {
      for (let p = Math.max(startPage, page - 1); p >= startPage; p -= 1) {
        const found = await listChunks(documentId, p)
        if (!alive) return
        if (found.length && found.every((c) => c.page === p)) {
          setFallback({ key: fallbackKey, chunks: found })
          return
        }
      }
    })().catch((e) => alive && setError(messageOf(e)))
    return () => {
      alive = false
    }
  }, [needsFallback, documentId, page, startPage, fallbackKey])
  const fallbackChunks = needsFallback && fallback?.key === fallbackKey ? fallback.chunks : null

  const run = async (fn: () => Promise<void>): Promise<void> => {
    // Block a second click before React commits the disabled state.
    if (pendingWrite.current) return
    pendingWrite.current = true
    setSaving(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      pendingWrite.current = false
      setSaving(false)
    }
  }

  const here = active && active.document_id === documentId ? active : null
  const startPos = here?.start ? [here.start.page, here.start.ordinal] : null
  const beforeStart = (c: ChunkInfo): boolean =>
    !!startPos && (c.page < startPos[0] || (c.page === startPos[0] && c.ordinal < startPos[1]))
  const finish = (sessionId: number, chunkId: number): Promise<void> =>
    run(async () => {
      const s = await finishSession(sessionId, chunkId, focusedSeconds, pauseLog(timer, Date.now()))
      setActive(null)
      onEnded?.(s)
      setSaved(s)
      setPick('')
    })
  // M3.2 guided expiry: when time is up, offer one click that ends at the last eligible
  // paragraph (current page, else the last readable page) and opens the recall gate via
  // onEnded. Nothing ends on its own; the per-paragraph "End here" choice stays below.
  const lastEligible = (list: ChunkInfo[] | null | undefined): ChunkInfo | undefined =>
    list?.filter((c) => !beforeStart(c)).at(-1)
  const guidedEnd =
    timeUp && here ? (lastEligible(chunks) ?? lastEligible(fallbackChunks)) : undefined

  return (
    <aside
      aria-label={copy('bookmarks')}
      className="reader-bookmarks flex w-80 shrink-0 flex-col gap-3 overflow-auto"
    >
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {errorText(error)}
        </div>
      )}

      {active && (
        <div role="status" className="rounded-lg border border-line p-3 text-sm">
          <p>
            {copy('readingSince', {
              page: active.start?.page ?? '',
              ordinal: (active.start?.ordinal ?? 0) + 1,
              title: active.document_title
            })}
          </p>
          <Button
            className="mt-2"
            disabled={saving}
            onClick={() =>
              run(async () => {
                await cancelSession(active.id)
                setActive(null)
                onCancelled?.()
              })
            }
          >
            {copy('cancelSession')}
          </Button>
        </div>
      )}

      {here && guidedEnd && (
        <section
          aria-label={copy('finishSession')}
          className="rounded-lg border-2 border-accent bg-surface-2 p-3 text-sm"
        >
          <h2 className="font-semibold">{copy('finishHeading')}</h2>
          <p className="mt-1 text-muted">{copy('finishHint')}</p>
          <Button
            variant="primary"
            className="mt-2 w-full"
            disabled={saving}
            onClick={() => finish(here.id, guidedEnd.id)}
          >
            {copy('finishButton', { page: guidedEnd.page, ordinal: guidedEnd.ordinal + 1 })}
          </Button>
        </section>
      )}

      {saved && (
        <section
          aria-label={copy('sessionSaved')}
          className="rounded-lg border border-line p-3 text-sm"
        >
          <h2 className="font-semibold">{copy('sessionSaved')}</h2>
          <p className="text-muted">
            {copy('savedPages', {
              start: saved.start?.page ?? '',
              end: saved.end?.page ?? '',
              minutes: Math.round(saved.focused_seconds / 60)
            })}
          </p>
          {saved.quality && (
            <details className="text-muted">
              <summary className="cursor-pointer">
                {copy('sessionQuality', { quality: qualityLabel(saved.quality, locale) })}
              </summary>
              <p>{qualityReason(saved.quality, locale)}</p>
              {saved.quality.status === 'scored' && (
                <p>{copy('qualityFormula', { formula: saved.quality.formula })}</p>
              )}
            </details>
          )}
          {saved.tags.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-1">
              {saved.tags.map((t) => (
                <li key={t.id} className="rounded border border-line px-1.5 text-xs">
                  {t.title}
                </li>
              ))}
            </ul>
          )}
          {saved.needs_tagging && (
            <div className="mt-2 flex flex-col gap-2">
              <p>{copy('pickTopic')}</p>
              <select
                aria-label={copy('syllabusNode')}
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              >
                <option value="">{copy('chooseNode')}</option>
                {nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
              <Button
                disabled={saving || !pick}
                onClick={() => run(async () => setSaved(await setSessionTags(saved.id, [pick])))}
              >
                {copy('saveTag')}
              </Button>
            </div>
          )}
          {saved.source_budget.map((b) => (
            <p key={b.node_id} className="mt-2 rounded border border-warning p-2 text-warning">
              {copy('readingHistory', { title: b.title, count: b.sources })}
            </p>
          ))}
        </section>
      )}

      {!active && <LateNightNotice />}
      <h2 className="text-sm font-semibold">{copy('pageParagraphs', { page })}</h2>
      {!visible && (
        <p aria-live="polite" className="text-sm text-muted">
          {copy('loadingParagraphs', { page })}
        </p>
      )}
      {visible?.error && (
        <div className="flex flex-col items-start gap-2 rounded-lg border border-danger p-2">
          <p role="alert" className="text-sm text-danger">
            {visible.error.kind === 'differentPage'
              ? copy('differentPage')
              : copy('paragraphFailure', { detail: errorText(visible.error.problem) })}
          </p>
          <Button onClick={() => setPageReloads((n) => n + 1)}>{copy('retryParagraphs')}</Button>
        </div>
      )}
      {chunks && chunks.length === 0 && (
        <p className="text-sm text-muted">
          {readingOnly ? copy('readingOnly') : copy('noReadableText')}
        </p>
      )}
      {here && fallbackChunks && (
        <div className="rounded-lg border border-line p-2 text-sm">
          <p>{copy('fallbackFinish', { page: fallbackChunks[0].page })}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {fallbackChunks.map((c) => (
              <li key={c.id}>
                <p className="mb-1 text-muted">{snippet(c.text)}</p>
                <Button
                  disabled={saving || beforeStart(c)}
                  aria-label={copy('endAtOnPage', { ordinal: c.ordinal + 1, page: c.page })}
                  onClick={() => finish(here.id, c.id)}
                >
                  {copy('endHere')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {chunks?.some((c) => c.text_source) && (
        <p className="text-xs text-muted">{copy('ocrLimits')}</p>
      )}
      <ol className="flex flex-col gap-2">
        {chunks?.map((c) => (
          <li key={c.id} className="rounded-lg border border-line p-2 text-sm">
            {!(practice?.key === key && practice.chunkId === c.id) && (
              <p className="mb-2 text-muted">
                {snippet(c.text)}
                <TextOrigin chunk={c} />
              </p>
            )}
            {here ? (
              <Button
                disabled={saving || beforeStart(c)}
                aria-label={copy('endAt', { ordinal: c.ordinal + 1 })}
                onClick={() => finish(here.id, c.id)}
              >
                {copy('endHere')}
              </Button>
            ) : (
              <Button
                aria-label={copy('startAt', { ordinal: c.ordinal + 1 })}
                disabled={saving || !!active}
                onClick={() =>
                  run(async () => {
                    setActive(await startSession(documentId, c.id))
                    setSaved(null)
                    petEvent('session_start')
                    onStarted?.()
                  })
                }
              >
                {copy('startHere')}
              </Button>
            )}
            {!c.text_source && (
              <Button
                variant="ghost"
                aria-label={copy('askAt', { ordinal: c.ordinal + 1 })}
                onClick={() => {
                  setPractice(null)
                  setRelated(null)
                  setAsk({ key, chunkId: c.id })
                }}
              >
                {copy('askPassage')}
              </Button>
            )}
            {!annotationsLocked && !c.text_source && (
              <Button
                variant="ghost"
                aria-label={copy('annotateAt', { ordinal: c.ordinal + 1 })}
                onClick={() => {
                  setPractice(null)
                  setRelated(null)
                  setAnnotation({ key, chunkId: c.id })
                }}
              >
                {copy('annotate')}
              </Button>
            )}
            {!annotationsLocked && !c.text_source && (
              <Button
                variant="ghost"
                aria-label={copy('recallAt', { ordinal: c.ordinal + 1 })}
                onClick={() => {
                  setAsk(null)
                  setAnnotation(null)
                  setRelated(null)
                  setPractice({ key, chunkId: c.id })
                }}
              >
                {copy('practiceRecall')}
              </Button>
            )}
            {!annotationsLocked && loadedBookSha256 && !c.text_source && (
              <Button
                variant="ghost"
                aria-label={copy('pyqAt', { ordinal: c.ordinal + 1 })}
                onClick={() => {
                  setPractice(null)
                  setAsk(null)
                  setAnnotation(null)
                  setRelated({ key, chunkId: c.id })
                }}
              >
                {copy('relatedPyqs')}
              </Button>
            )}
            {!annotationsLocked &&
              loadedBookSha256 &&
              related?.key === key &&
              related.chunkId === c.id && (
                <PyqRelevancePanel
                  key={`${loadedBookSha256}:${key}:${c.id}:${c.char_start}:${c.char_end}:${c.text}`}
                  loadedBookSha256={loadedBookSha256}
                  documentId={documentId}
                  chunk={c}
                  onClose={() => setRelated(null)}
                />
              )}
            {!annotationsLocked && practice?.key === key && practice.chunkId === c.id && (
              <StudyCardPanel
                key={`${key}:${c.id}:${c.char_start}:${c.char_end}:${c.text}`}
                documentId={documentId}
                chunk={c}
                onClose={() => setPractice(null)}
              />
            )}
            {!annotationsLocked && annotation?.key === key && annotation.chunkId === c.id && (
              <AnnotationPanel
                key={`${key}:${c.id}:${c.char_start}:${c.char_end}:${c.text}`}
                documentId={documentId}
                chunk={c}
                onClose={() => setAnnotation(null)}
              />
            )}
            {ask?.key === key && ask.chunkId === c.id && (
              <SourceAnswerPanel
                key={`${key}:${c.id}`}
                documentId={documentId}
                chunk={c}
                onClose={() => setAsk(null)}
              />
            )}
          </li>
        ))}
      </ol>
    </aside>
  )
}
