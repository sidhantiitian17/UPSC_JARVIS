import { useEffect, useRef, useState } from 'react'
import { getDocumentFile } from '../../api/client'
import { Button } from '../../components/ui/button'
import { useGate } from '../../gate/gate-host'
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

const LEAD_CHARS = 200

function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

/** The start of a long paragraph, cut at a word, for when the whole text does not match the page. */
function lead(quote: string): string | null {
  if (quote.length <= LEAD_CHARS) return null
  const cut = quote.slice(0, LEAD_CHARS + 1)
  const space = cut.lastIndexOf(' ')
  return space > 0 ? cut.slice(0, space) : null
}

function PassagePage({ pane, engine }: { pane: SplitPane; engine: PdfEngine }): React.JSX.Element {
  const boxRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [shown, setShown] = useState<{ rects: CitationRect[] | null } | null>(null)

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | null = null
    ;(async () => {
      try {
        const file = await getDocumentFile(pane.document_id)
        const bytes = decodeBase64(file.base64)
        // Hash before the engine may transfer the buffer to its worker.
        if ((await digestLoadedEdition(bytes)) !== pane.book_sha256) {
          throw new Error(
            'This PDF differs from the compared edition. Compare again before reading it here.'
          )
        }
        if (!alive) return
        const opened = await engine.open(bytes)
        if (!alive) return opened.destroy()
        handle = opened
        if (pane.page < 1 || pane.page > opened.numPages) {
          throw new Error('This page is not in the current PDF.')
        }
        const page = await opened.getPage(pane.page)
        const canvas = canvasRef.current
        const text = textRef.current
        const stage = stageRef.current
        if (!alive || !canvas || !text || !stage) return
        const width = boxRef.current?.clientWidth ?? 0
        await page.render(canvas, text, width > 48 ? (width - 16) / page.baseWidth : 1)
        if (!alive) return
        const start = lead(pane.quote)
        const rects =
          measuredCitationRects(text, stage, pane.quote) ??
          (start ? measuredCitationRects(text, stage, start) : null)
        setShown({ rects })
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : 'This page could not be shown.')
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
      aria-label={`${pane.title}, page ${pane.page}`}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-2"
    >
      <h4 className="font-semibold">
        {pane.title} · Page {pane.page}
      </h4>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : (
        <>
          {!shown && <p role="status">Opening page…</p>}
          {shown && !shown.rects && (
            <p className="text-xs text-muted">
              The paragraph could not be located exactly on the page; it is quoted below.
            </p>
          )}
          <div ref={boxRef} data-testid="split-page" className="max-h-[70vh] overflow-auto">
            <div ref={stageRef} className="relative mx-auto w-fit">
              <canvas ref={canvasRef} aria-label={`${pane.title} page ${pane.page}`} />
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
      <blockquote className="whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-sm">
        {pane.quote}
      </blockquote>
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
  const { annotationsLocked } = useGate()
  return (
    <section aria-label="Side-by-side pages" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-lg font-semibold">Side-by-side pages</h3>
        <Button onClick={onClose}>Close side-by-side view</Button>
      </div>
      {question && (
        <div className="rounded-lg border border-line p-3">
          <p className="text-sm text-muted">
            PYQ {question.year} · {question.tags.join(', ') || 'No accepted tags'}
          </p>
          <p className="whitespace-pre-wrap break-words">{question.stem}</p>
        </div>
      )}
      {annotationsLocked ? (
        <p role="status">Pages are hidden while a recall gate or privacy action is open.</p>
      ) : (
        <div className={`grid gap-3 ${panes.length > 2 ? 'xl:grid-cols-3' : 'lg:grid-cols-2'}`}>
          {panes.map((pane) => (
            <PassagePage key={pane.key} pane={pane} engine={engine} />
          ))}
        </div>
      )}
    </section>
  )
}
