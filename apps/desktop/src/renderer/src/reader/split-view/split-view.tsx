import { useEffect, useRef, useState } from 'react'
import { getDocumentFile } from '../../api/client'
import { Button } from '../../components/ui/button'
import { useGate } from '../../gate/gate-host'
import { useReaderToolsText } from '../../i18n/screens/reader-tools'
import { digestLoadedEdition } from '../checked-source'
import { measuredCitationRects, type CitationRect } from '../citation-highlight'
import type { PdfDocHandle, PdfEngine } from '../pdf-engine'
import { pdfjsEngine } from '../pdfjs-engine'

export type SplitPane = {
  key: number
  document_id: number
  page: number
  title: string
  quote: string
  book_sha256: string
}
export type SplitQuestion = { year: number; stem: string; tags: string[] }

const MAX_FILE_BYTES = 32 * 1024 * 1024

type PageProblem =
  'splitFile' | 'splitSize' | 'splitEdition' | 'splitPage' | 'splitWidth' | 'splitFailure'
class PageDisplayError extends Error {
  constructor(readonly key: PageProblem) {
    super(key)
  }
}

function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

function PassagePage({ pane, engine }: { pane: SplitPane; engine: PdfEngine }): React.JSX.Element {
  const text = useReaderToolsText()
  const boxRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<{ key: PageProblem } | { detail: string } | null>(null)
  const [shown, setShown] = useState<{ rects: CitationRect[] | null } | null>(null)

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | null = null
    ;(async () => {
      try {
        const file = await getDocumentFile(pane.document_id)
        if (!alive) return
        if (
          file.contentType !== 'application/pdf' ||
          typeof file.base64 !== 'string' ||
          file.base64.length > 4 * Math.ceil(MAX_FILE_BYTES / 3)
        ) {
          throw new PageDisplayError('splitFile')
        }
        const bytes = decodeBase64(file.base64)
        if (bytes.length > MAX_FILE_BYTES) throw new PageDisplayError('splitSize')
        // Hash before the engine may transfer the buffer to its worker.
        if ((await digestLoadedEdition(bytes)) !== pane.book_sha256) {
          throw new PageDisplayError('splitEdition')
        }
        if (!alive) return
        const opened = await engine.open(bytes)
        if (!alive) return opened.destroy()
        handle = opened
        if (pane.page < 1 || pane.page > opened.numPages) {
          throw new PageDisplayError('splitPage')
        }
        const page = await opened.getPage(pane.page)
        const canvas = canvasRef.current
        const text = textRef.current
        const stage = stageRef.current
        if (!alive || !canvas || !text || !stage) return
        if (!Number.isFinite(page.baseWidth) || page.baseWidth <= 0) {
          throw new PageDisplayError('splitWidth')
        }
        const width = Math.min(boxRef.current?.clientWidth ?? 0, 800)
        await page.render(canvas, text, width > 48 ? (width - 16) / page.baseWidth : 1)
        if (!alive) return
        setShown({ rects: measuredCitationRects(text, stage, pane.quote) })
      } catch (e) {
        handle?.destroy()
        handle = null
        if (alive)
          setError(
            e instanceof PageDisplayError
              ? { key: e.key }
              : e instanceof Error
                ? e.message
                  ? { detail: e.message }
                  : null
                : { key: 'splitFailure' }
          )
      }
    })()
    return () => {
      alive = false
      handle?.destroy()
      handle = null
    }
  }, [pane.document_id, pane.page, pane.quote, pane.book_sha256, engine])

  // Bring the paragraph into view inside this pane only; the screen itself stays put.
  useEffect(() => {
    const first = shown?.rects?.[0]
    if (first && boxRef.current) boxRef.current.scrollTop = Math.max(0, first.top - 48)
  }, [shown])

  return (
    <section
      aria-label={text('splitName', { title: pane.title, page: pane.page })}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-2"
    >
      <h4 className="font-semibold">
        {text('splitHeading', { title: pane.title, page: pane.page })}
      </h4>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </p>
      ) : (
        <>
          {!shown && <p role="status">{text('splitOpening')}</p>}
          {shown && !shown.rects && <p className="text-xs text-muted">{text('splitNotLocated')}</p>}
          <div
            ref={boxRef}
            data-testid="split-page"
            style={{ opacity: shown ? undefined : 0 }}
            className="max-h-[70vh] overflow-auto"
          >
            <div ref={stageRef} className="relative mx-auto w-fit">
              <canvas
                ref={canvasRef}
                aria-label={text('splitCanvas', { title: pane.title, page: pane.page })}
              />
              <div ref={textRef} className="textLayer absolute left-0 top-0" />
              {shown?.rects && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  {shown.rects.map((rect, index) => (
                    <div
                      key={index}
                      data-testid="split-highlight-rect"
                      className="absolute rounded-sm border border-amber-600/80 bg-amber-400/35"
                      style={rect}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {shown && !error && (
        <blockquote className="whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-sm">
          {pane.quote}
        </blockquote>
      )}
    </section>
  )
}

/** Two or more saved passages on their real PDF pages, next to each other. */
export function SplitView({
  panes,
  question,
  engine = pdfjsEngine,
  onClose
}: {
  panes: SplitPane[]
  question?: SplitQuestion
  engine?: PdfEngine
  onClose: () => void
}): React.JSX.Element {
  const text = useReaderToolsText()
  const { annotationsLocked, privacyPending, privacyUncertain, privacyRevision } = useGate()
  const blocked = annotationsLocked || privacyPending || privacyUncertain
  const valid =
    panes.length >= 2 &&
    panes.length <= 3 &&
    new Set(panes.map((p) => p.document_id)).size === panes.length &&
    panes.every(
      (p) =>
        Number.isSafeInteger(p.document_id) &&
        p.document_id > 0 &&
        Number.isSafeInteger(p.page) &&
        p.page > 0 &&
        /^[0-9a-f]{64}$/.test(p.book_sha256) &&
        typeof p.quote === 'string' &&
        p.quote.trim().length > 0 &&
        p.quote.length <= 1800
    )
  return (
    <section aria-label={text('splitLabel')} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-lg font-semibold">{text('splitLabel')}</h3>
        <Button onClick={onClose}>{text('splitClose')}</Button>
      </div>
      {!blocked && valid && question && (
        <div className="rounded-lg border border-line p-3">
          <p className="text-sm text-muted">
            {text('splitQuestion', {
              year: question.year,
              tags: question.tags.join(', ') || text('splitNoTags')
            })}
          </p>
          <p className="whitespace-pre-wrap break-words">{question.stem}</p>
        </div>
      )}
      {blocked ? (
        <p role="status">{text('splitHidden')}</p>
      ) : !valid ? (
        <p role="alert">{text('splitInvalid')}</p>
      ) : (
        <div className={`grid gap-3 ${panes.length > 2 ? 'xl:grid-cols-3' : 'lg:grid-cols-2'}`}>
          {panes.map((pane) => (
            <PassagePage
              key={JSON.stringify([
                privacyRevision,
                pane.document_id,
                pane.page,
                pane.book_sha256,
                pane.quote
              ])}
              pane={pane}
              engine={engine}
            />
          ))}
        </div>
      )}
    </section>
  )
}
