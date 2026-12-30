import { useCallback, useEffect, useRef, useState } from 'react'
import { getDocumentFile, getDocumentInfo, savePosition, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import type { PdfDocHandle, PdfEngine } from './pdf-engine'
import { useGate } from '../gate/gate-host'
import { useTimer } from '../timer/timer-context'
import { BookmarkPanel } from './bookmark-panel'
import { ScannedPageOcr } from './scanned-page-ocr'
import { digestLoadedEdition, recheckPassage, type CheckedPassage } from './checked-source'
import { pdfjsEngine } from './pdfjs-engine'
import { measuredCitationRects, type CitationRect } from './citation-highlight'
import { ZOOM_STEPS, clampPage, nextZoom } from './reader-state'
import { MarkOverlay, PageMarksBar } from './page-marks'
import { usePageMarks } from './use-page-marks'
import { PageStrip } from './page-strip'
import { usePageStrip } from './use-page-strip'
import { RangePyqs } from './range-pyqs'
import { NcertPagePyqs } from './ncert-page-pyqs'
import { usePageTime } from './use-page-time'
import { useModsProfile } from '../mods/use-mods-profile'
import { useLocale } from '../i18n/locale-context'
import type { Arrival, OpenBook, TopicTrail } from './subject-books/topic-trail'
import { useSubjectReading } from './subject-books/use-subject-reading'
import { READER_MESSAGES, type ReaderMessageKey } from '../i18n/screens/reader'
import { screenText } from '../i18n/screens/types'

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

type PdfProblem = { raw: string } | { reason?: string }

function describe(e: unknown): PdfProblem {
  const detail = (e as { body?: { detail?: string } } | null)?.body?.detail
  if (detail) return { raw: detail }
  return { reason: e instanceof Error ? e.message : undefined }
}

type Props = {
  documentId: number
  onBack: () => void
  engine?: PdfEngine
  initialPage?: number
  initialCitation?: CheckedPassage
  /** The other main books of the subject: where this one opens, and how another is opened. */
  arrival?: Arrival
  trail?: TopicTrail
  onOpenBook?: OpenBook
}

export function ReaderView({
  documentId,
  onBack,
  engine = pdfjsEngine,
  initialPage,
  initialCitation,
  arrival,
  trail,
  onOpenBook
}: Props): React.JSX.Element {
  const { locale, t } = useLocale()
  const copy = (key: ReaderMessageKey, vars?: Record<string, number | string>): string =>
    screenText(READER_MESSAGES, locale, key, vars)
  const [doc, setDoc] = useState<LibraryDocument | null>(null)
  const [pdf, setPdf] = useState<PdfDocHandle | null>(null)
  const [documentGeneration, setDocumentGeneration] = useState(0)
  const [loadedEdition, setLoadedEdition] = useState<{ documentId: number; digest: string } | null>(
    null
  )
  const [page, setPage] = useState(1)
  const { profile, initialProfile } = useModsProfile()
  // A late initial preference can fill the default, but neither a confirmed
  // edit nor a delayed response can replace an explicitly selected zoom.
  const [zoomChoice, setZoom] = useState<'fit' | number | null>(arrival?.zoom ?? null)
  const defaultZoom = initialProfile?.reader_default_zoom
  const zoom = zoomChoice ?? (defaultZoom === '125' ? 1.25 : defaultZoom === '100' ? 1 : 'fit')
  const compact = profile.reader_density === 'compact'
  const [invert, setInvert] = useState(() => document.documentElement.dataset.theme !== 'light')
  const [error, setError] = useState<PdfProblem | null>(null)
  const [pageText, setPageText] = useState('1')
  const timer = useTimer()
  const gate = useGate()
  const [sessionRunning, setSessionRunning] = useState(false)
  const locked = timer.state.status === 'expired' && timer.state.kind === 'focus'
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const screenRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pageKey = `${documentId}:${documentGeneration}:${page}:${zoom}`
  const [renderIdentity, setRenderIdentity] = useState({ pageKey, generation: 0 })
  if (renderIdentity.pageKey !== pageKey) {
    setRenderIdentity({ pageKey, generation: renderIdentity.generation + 1 })
  }
  const renderKey = `${renderIdentity.pageKey}:${renderIdentity.generation}`
  const [renderedKey, setRenderedKey] = useState<string | null>(null)
  const [citationHighlight, setCitationHighlight] = useState<{
    key: string
    rectangles: CitationRect[] | null
  } | null>(null)
  const scrolledCitation = useRef<string | null>(null)
  const askReference = initialCitation?.ask_reference
  const receiptReference = initialCitation?.ncert_receipt_reference
  const receiptKey = receiptReference
    ? JSON.stringify([receiptReference.request, receiptReference.checked_span?.span_digest ?? null])
    : ''
  const [checkedReceiptKey, setCheckedReceiptKey] = useState<string | null>(null)
  const receiptVisible =
    !receiptReference ||
    (!gate.privacyPending &&
      !gate.privacyUncertain &&
      gate.privacyRevision === receiptReference.privacy_revision)
  const askVisible =
    !askReference ||
    (!gate.privacyPending &&
      !gate.privacyUncertain &&
      gate.privacyRevision === askReference.privacy_revision)
  const canHighlight = !!(
    pdf &&
    initialCitation &&
    page === initialCitation.page &&
    loadedEdition?.documentId === documentId &&
    loadedEdition.digest === initialCitation.book_sha256 &&
    askVisible &&
    receiptVisible &&
    (!receiptReference || checkedReceiptKey === receiptKey) &&
    !locked &&
    !gate.annotationsLocked
  )
  const highlightKey = `${renderKey}:${initialCitation?.source_digest ?? ''}:${receiptKey}`
  const visibleHighlight =
    canHighlight && renderedKey === renderKey && citationHighlight?.key === highlightKey
      ? citationHighlight
      : null
  const [scale, setScale] = useState(1)
  const savedPage = useRef(1)
  const total = pdf?.numPages ?? doc?.page_count ?? 1
  const reading = !!pdf && doc?.id === documentId && !locked && !gate.annotationsLocked
  const [strip, refreshStrip] = usePageStrip(documentId)
  usePageTime(documentId, page, reading, refreshStrip)
  // Highlights need the book's own words, so scanned books keep only bookmarks and reading.
  const canMark = reading && !doc.scanned && loadedEdition?.documentId === documentId
  const pageMarks = usePageMarks(
    documentId,
    page,
    canMark ? loadedEdition.digest : undefined,
    refreshStrip
  )
  const pageReady = renderedKey === renderKey

  // The Study screen keeps its scroll position, so a book opened far down would hide the controls.
  useEffect(() => {
    screenRef.current?.scrollIntoView?.({ block: 'start' })
  }, [])

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | null = null
    ;(async () => {
      try {
        setCheckedReceiptKey(null)
        const info = await getDocumentInfo(documentId)
        if (initialCitation) {
          if (initialCitation.document_id !== documentId || initialCitation.page !== initialPage)
            throw new Error('The source locator does not match this document and page.')
          await recheckPassage(initialCitation)
        }
        if (!alive) return
        const file = await getDocumentFile(documentId)
        const bytes = decodeBase64(file.base64)
        // Hash the actual PDF buffer before PDF.js may transfer it to a worker.
        // Ordinary reading remains usable if WebCrypto is unavailable; verified evidence tools do not.
        const digestPromise = digestLoadedEdition(bytes).catch(() => null)
        if (initialCitation && (await digestPromise) !== initialCitation.book_sha256)
          throw new Error('The loaded PDF edition differs from the selected passage.')
        if (!alive) return
        const opened = await engine.open(bytes)
        if (!alive) return opened.destroy()
        handle = opened
        if (
          initialCitation &&
          (initialCitation.page < 1 || initialCitation.page > opened.numPages)
        ) {
          throw new Error('The selected passage page is absent in the loaded edition.')
        }
        if (
          initialCitation?.syllabus_reference ||
          initialCitation?.ca_mains_reference ||
          initialCitation?.ncert_receipt_reference
        )
          await recheckPassage(initialCitation)
        if (!alive) return
        const start = clampPage(initialPage ?? info.last_page, opened.numPages)
        savedPage.current = start
        setDoc(info)
        setPage(start)
        setPageText(String(start))
        // Ordinary reading must not wait for a digest, even if WebCrypto hangs or
        // fails. A cited opening already checked the digest above.
        setLoadedEdition(null)
        setDocumentGeneration((generation) => generation + 1)
        setCheckedReceiptKey(receiptKey || null)
        setPdf(opened)
        void digestPromise.then((loadedDigest) => {
          if (alive && handle === opened && loadedDigest !== null) {
            setLoadedEdition({ documentId, digest: loadedDigest })
          }
        })
      } catch (e) {
        handle?.destroy()
        handle = null
        if (alive) setError(describe(e))
      }
    })()
    return () => {
      alive = false
      handle?.destroy()
      handle = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialPage is only used when opening
  }, [documentId, engine, receiptKey])

  useEffect(() => {
    const canvas = canvasRef.current
    const text = textRef.current
    const stage = stageRef.current
    if (!pdf || !canvas || !text || !stage) return
    let alive = true
    pdf
      .getPage(page)
      .then(async (p) => {
        const width = scrollRef.current?.clientWidth ?? 0
        const next = zoom === 'fit' ? (width > 48 ? (width - 32) / p.baseWidth : 1) : zoom
        if (!alive) return
        setScale(next)
        await p.render(canvas, text, next)
        if (alive && stageRef.current === stage && textRef.current === text && stage.isConnected)
          setRenderedKey(renderKey)
      })
      .catch((e) => alive && setError(describe(e)))
    return () => {
      alive = false
    }
  }, [pdf, page, zoom, renderKey])

  useEffect(() => {
    const stage = stageRef.current
    const text = textRef.current
    const viewport = scrollRef.current
    if (
      !canHighlight ||
      renderedKey !== renderKey ||
      !stage ||
      !text ||
      !viewport ||
      !initialCitation
    )
      return
    const selectedQuote =
      initialCitation.ncert_receipt_reference?.selected_quote ??
      initialCitation.ask_reference?.selected_quote
    const checkedSpan = initialCitation.ncert_receipt_reference?.checked_span
    const rectangles = checkedSpan
      ? measuredCitationRects(text, stage, checkedSpan.quote)
      : (initialCitation.ask_reference || initialCitation.ncert_receipt_reference) &&
          typeof selectedQuote !== 'string'
        ? null
        : measuredCitationRects(text, stage, initialCitation.quote, selectedQuote ?? undefined)
    setCitationHighlight({ key: highlightKey, rectangles })
    if (rectangles?.length && !viewport.closest('[inert]')) {
      const openedCitation = `${documentId}:${documentGeneration}:${initialCitation.source_digest}:${receiptKey}`
      if (scrolledCitation.current !== openedCitation) {
        scrolledCitation.current = openedCitation
        const pageBounds = stage.getBoundingClientRect()
        const viewportBounds = viewport.getBoundingClientRect()
        const first = rectangles[0]
        viewport.scrollTop = Math.max(
          0,
          Math.min(
            Math.max(0, viewport.scrollHeight - viewport.clientHeight),
            viewport.scrollTop + pageBounds.top - viewportBounds.top + first.top - 16
          )
        )
      }
    }
  }, [
    canHighlight,
    renderedKey,
    renderKey,
    highlightKey,
    initialCitation,
    receiptKey,
    documentId,
    documentGeneration
  ])

  useEffect(() => {
    if (!pdf || page === savedPage.current) return
    const t = setTimeout(() => {
      savePosition(documentId, page)
        .then(() => (savedPage.current = page))
        .catch(() => undefined) // position is best-effort; reading must never be interrupted
    }, 300)
    return () => clearTimeout(t)
  }, [pdf, page, documentId])

  const goTo = useCallback(
    (p: number) => {
      if (locked) return
      const next = clampPage(p, total)
      setPage(next)
      setPageText(String(next))
    },
    [total, locked]
  )

  const subject = useSubjectReading({
    documentId,
    page,
    zoom,
    ready: pageReady,
    closed: locked || gate.annotationsLocked,
    sha256: canMark ? loadedEdition.digest : undefined,
    arrival,
    trail,
    onOpenBook,
    goTo,
    scrollRef,
    stageRef,
    textRef
  })

  useEffect(() => {
    const scope = scrollRef.current
    if (pdf && document.activeElement === document.body && scope && !scope.closest('[inert]'))
      scope.focus()
  }, [pdf])

  const onPageKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const scope = scrollRef.current
    const target = e.target instanceof Element ? e.target : null
    if (
      !scope ||
      !target ||
      !scope.contains(target) ||
      !scope.contains(document.activeElement) ||
      scope.closest('[inert]') ||
      locked ||
      e.defaultPrevented ||
      e.repeat ||
      e.nativeEvent.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.shiftKey ||
      target.closest(
        'input,textarea,select,button,a[href],[contenteditable]:not([contenteditable="false"])'
      )
    )
      return

    const next = e.key === 'ArrowRight' || e.key === 'PageDown'
    const previous = e.key === 'ArrowLeft' || e.key === 'PageUp'
    if (!next && !previous) return
    // At zoomed/scrollable positions preserve browser-native scrolling before
    // treating the edge as an intentional page turn.
    const vertical = e.key === 'PageDown' || e.key === 'PageUp'
    const canScroll = vertical
      ? next
        ? scope.scrollTop + scope.clientHeight < scope.scrollHeight - 1
        : scope.scrollTop > 0
      : next
        ? scope.scrollLeft + scope.clientWidth < scope.scrollWidth - 1
        : scope.scrollLeft > 0
    if (canScroll) return
    e.preventDefault()
    goTo(page + (next ? 1 : -1))
  }

  const stepZoom = (dir: 1 | -1): void => {
    if (locked) return
    const next = nextZoom(scale, dir)
    if (next !== undefined) setZoom(next)
  }
  const atMax = scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1]
  const atMin = scale <= ZOOM_STEPS[0]

  return (
    <section
      ref={screenRef}
      data-reader-density={profile.reader_density}
      className={
        compact
          ? 'reader-screen look-quiet flex h-full flex-col gap-2'
          : 'reader-screen look-quiet flex h-full flex-col gap-3'
      }
    >
      <header
        className={
          compact ? 'flex flex-wrap items-center gap-1' : 'flex flex-wrap items-center gap-2'
        }
      >
        <Button lang={locale} onClick={onBack}>
          {t('backLibrary')}
        </Button>
        <h1 lang={doc ? undefined : locale} className="mr-auto text-xl font-semibold">
          {doc?.title ?? t('reader')}
        </h1>
        <Button
          lang={locale}
          aria-label={t('previousPage')}
          disabled={locked || page <= 1}
          onClick={() => goTo(page - 1)}
        >
          ‹
        </Button>
        <input
          type="number"
          lang={locale}
          aria-label={t('pageNumber')}
          min={1}
          max={total}
          value={pageText}
          onChange={(e) => setPageText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && goTo(Number(pageText))}
          onBlur={() => goTo(Number(pageText))}
          className="min-h-10 w-20 rounded-lg border border-line bg-app-bg px-2 text-center text-sm"
        />
        <span lang={locale} className="text-sm text-muted">
          {t('ofPages')} {total}
        </span>
        <Button
          lang={locale}
          aria-label={t('nextPage')}
          disabled={locked || page >= total}
          onClick={() => goTo(page + 1)}
        >
          ›
        </Button>
        <Button
          lang={locale}
          aria-label={t('zoomOut')}
          disabled={locked || atMin}
          onClick={() => stepZoom(-1)}
        >
          −
        </Button>
        <Button
          lang={locale}
          aria-label={t('zoomIn')}
          disabled={locked || atMax}
          onClick={() => stepZoom(1)}
        >
          +
        </Button>
        <Button lang={locale} aria-label={t('fitWidth')} onClick={() => setZoom('fit')}>
          {t('fit')}
        </Button>
        <Button
          lang={locale}
          aria-label={t('darkPages')}
          aria-pressed={invert}
          onClick={() => setInvert(!invert)}
        >
          {t('darkPages')}
        </Button>
        {subject.switcher}
      </header>

      {pdf && <PageStrip data={strip} page={page} total={total} disabled={locked} onOpen={goTo} />}
      {pdf && !locked && <NcertPagePyqs doc={doc} page={page} onOpenPage={goTo} />}
      {canMark && !sessionRunning && !gate.privacyPending && !gate.privacyUncertain && (
        <RangePyqs
          key={`${documentId}:${documentGeneration}:${page}:${loadedEdition.digest}:${gate.privacyRevision}:${gate.gateRevision}`}
          documentId={documentId}
          page={page}
          total={total}
          bookSha256={loadedEdition.digest}
        />
      )}
      {canMark && (
        <PageMarksBar
          key={`${documentId}:${page}`}
          api={pageMarks}
          ready={pageReady}
          textRef={textRef}
          actions={subject.lineActions}
        />
      )}
      {subject.lineList}
      {subject.answer}

      {error && (
        <div role="alert" className="rounded-lg border border-danger p-3 text-sm text-danger">
          {'raw' in error
            ? error.raw
            : error.reason
              ? copy('pdfFailedDetail', { detail: error.reason })
              : copy('pdfFailed')}
        </div>
      )}

      {sessionRunning && timer.state.status === 'idle' && (
        <div className="flex items-center gap-3 rounded-lg border border-line p-3 text-sm">
          <span>{copy('timerMissing')}</span>
          <Button lang={locale} onClick={() => timer.startFocus()}>
            {t('focusTimer')}
          </Button>
        </div>
      )}

      {canHighlight && initialCitation && (
        <section
          aria-label={receiptReference ? copy('ncertSource') : copy('verifiedSource')}
          className="max-h-48 shrink-0 overflow-auto rounded-lg border border-line bg-surface p-3 text-sm"
        >
          <h2 className="font-semibold">
            {receiptReference ? copy('ncertCandidate') : copy('verifiedPassage')}
          </h2>
          {receiptReference && <p className="text-xs text-muted">{copy('ncertCaution')}</p>}
          {initialCitation.ca_mains_reference && (
            <p className="text-xs text-muted">{copy('currentAffairsBinding')}</p>
          )}
          {initialCitation.syllabus_reference && (
            <p className="text-xs text-muted">{copy('ownerMapping')}</p>
          )}
          <p className="text-xs text-muted">
            {receiptReference?.checked_span
              ? copy('ncertSpan', {
                  page: initialCitation.page,
                  count: receiptReference.checked_span.members.length,
                  start: receiptReference.checked_span.char_start,
                  end: receiptReference.checked_span.char_end
                })
              : copy(receiptReference ? 'ncertChunk' : 'citationLocator', {
                  page: initialCitation.page,
                  ordinal: initialCitation.ordinal + 1,
                  start: initialCitation.char_start,
                  end: initialCitation.char_end
                })}
          </p>
          <blockquote className="mt-2 whitespace-pre-wrap break-words">
            {receiptReference?.selected_quote ?? initialCitation.quote}
          </blockquote>
          <p className="mt-2 text-xs text-muted">{copy('citationNote')}</p>
          <p role="status" className="mt-1 text-xs text-muted">
            {visibleHighlight?.rectangles
              ? copy('citationUnique')
              : visibleHighlight
                ? askReference || receiptReference
                  ? copy('citationLineMissing')
                  : copy('citationMatchMissing')
                : copy('citationChecking')}
          </p>
        </section>
      )}
      {pdf &&
        doc?.id === documentId &&
        doc.scanned &&
        loadedEdition?.documentId === documentId &&
        !locked &&
        !gate.annotationsLocked && (
          <details className="shrink-0 text-sm">
            <summary className="cursor-pointer text-muted">{copy('scannedOcrSummary')}</summary>
            <ScannedPageOcr
              key={`${documentId}:${documentGeneration}:${page}:${loadedEdition.digest}`}
              documentId={documentId}
              page={page}
              bookSha256={loadedEdition.digest}
              onOpenPage={goTo}
            />
          </details>
        )}
      <div
        className={
          compact
            ? 'reader-workspace flex min-h-0 flex-1 gap-2'
            : 'reader-workspace flex min-h-0 flex-1 gap-3'
        }
      >
        <div
          ref={scrollRef}
          role="region"
          aria-label="PDF page viewer"
          tabIndex={0}
          onKeyDown={onPageKey}
          className="relative min-h-0 flex-1 overflow-auto rounded-card border border-line bg-surface-2 p-4 [scrollbar-gutter:stable]"
        >
          {locked && !pdf && (
            <div
              role="status"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-app-bg/95 p-6 text-center"
            >
              {copy('lockedLoading')}
            </div>
          )}
          {locked && pdf && (
            <div
              role="alertdialog"
              aria-label={copy('timeUp')}
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-app-bg/95 p-6 text-center"
            >
              <h2 className="text-2xl font-semibold">{copy('timeUp')}</h2>
              <p className="max-w-sm text-muted">{copy('lockedHint')}</p>
            </div>
          )}
          <div
            key={initialCitation ? renderKey : 'ordinary-reader-stage'}
            ref={stageRef}
            data-testid="page-stage"
            data-invert={String(invert)}
            className="relative mx-auto w-fit"
          >
            <canvas
              ref={canvasRef}
              className={invert ? 'dark-page' : undefined}
              aria-label={copy('pageCanvas', { page })}
            />
            <div ref={textRef} className="textLayer absolute left-0 top-0" />
            {canMark && pageReady && pageMarks.marks && (
              <MarkOverlay
                key={renderKey}
                marks={pageMarks.marks}
                textRef={textRef}
                stageRef={stageRef}
              />
            )}
            {subject.signs}
            {visibleHighlight?.rectangles && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                {visibleHighlight.rectangles.map((rect, index) => (
                  <div
                    key={index}
                    data-testid="citation-highlight-rect"
                    className="absolute rounded-sm border border-amber-600/80 bg-amber-400/35"
                    style={rect}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        {pdf && (
          <BookmarkPanel
            documentId={documentId}
            page={page}
            readingOnly={doc?.id === documentId && doc.scanned && doc.chunks === 0}
            loadedBookSha256={
              loadedEdition?.documentId === documentId ? loadedEdition.digest : undefined
            }
            focusedSeconds={timer.focusedSeconds}
            annotationsLocked={locked || gate.annotationsLocked}
            timeUp={locked}
            onActive={setSessionRunning}
            onStarted={() => {
              setSessionRunning(true)
              timer.startFocus()
            }}
            onEnded={(s) => {
              setSessionRunning(false)
              timer.stop()
              gate.openGate({ sessionId: s.id, documentId })
            }}
            onCancelled={() => {
              setSessionRunning(false)
              timer.stop()
            }}
          />
        )}
      </div>
    </section>
  )
}
