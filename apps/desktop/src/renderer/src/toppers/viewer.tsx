import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { pdfjsEngine } from '../reader/pdfjs-engine'
import type { PdfDocHandle } from '../reader/pdf-engine'
import { base, link, reason, type CopyOpen, type TopperCopy } from './shared'

function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * One published copy, read inside the app. The sidecar fetches it transiently from its
 * publisher; nothing is kept. Opening at the publisher stays as the fallback.
 */
export function CopyViewer({
  copy,
  page: firstPage,
  onClose
}: {
  copy: TopperCopy
  page?: number | null
  onClose: () => void
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<PdfDocHandle>()
  const [page, setPage] = useState(Math.max(1, firstPage ?? 1))
  const [zoom, setZoom] = useState(1)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | undefined
    ;(async () => {
      const opened = await api<CopyOpen>('POST', `${base}/copies/${copy.key}/open`)
      const doc = await pdfjsEngine.open(bytesOf(opened.base64))
      if (!alive) return doc.destroy()
      handle = doc
      setPage((now) => Math.min(now, doc.numPages))
      setPdf(doc)
    })().catch(
      (e) =>
        alive &&
        setError(reason(e, 'This copy could not be opened in the app. Try it at the publisher.'))
    )
    return () => {
      alive = false
      handle?.destroy()
    }
  }, [copy.key, attempt])

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!pdf || !canvas.current || !text.current) return
      const sheet = await pdf.getPage(page)
      if (!alive || !canvas.current || !text.current) return
      const width = box.current?.clientWidth ?? 0
      const fit = width > 48 ? width / sheet.baseWidth : 1
      await sheet.render(canvas.current, text.current, fit * zoom)
    })().catch(() => undefined) // A newer page replaced this one.
    return () => {
      alive = false
    }
  }, [pdf, page, zoom])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rank = copy.rank ? `AIR ${copy.rank}` : 'rank not given'
  const year = copy.year ? `CSE ${copy.year}` : 'year not given'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Reading ${copy.label}`}
        className="flex max-h-full w-full max-w-4xl flex-col rounded-xl border border-line bg-surface p-4"
      >
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
          <div className="min-w-0">
            <h3 className="font-semibold [overflow-wrap:anywhere]">{copy.topper || copy.label}</h3>
            <p className="text-sm">
              {rank} · {year}
              {copy.paper && ` · ${copy.paper}`}
            </p>
            <p className="text-xs text-muted">
              Published by {copy.source}
              {copy.host && ` (${copy.host})`} · read here for your study, not kept by the app
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <a className={link} href={copy.url} target="_blank" rel="noreferrer">
              Open at {copy.host || 'the publisher'}
            </a>
            <Button autoFocus variant="primary" onClick={onClose} aria-label="Close reader">
              Close
            </Button>
          </div>
        </header>
        {error ? (
          <div className="flex flex-wrap items-center gap-3 py-6">
            <p role="alert" className="text-sm">
              {error}
            </p>
            <Button
              onClick={() => {
                setError('')
                setAttempt((n) => n + 1)
              }}
            >
              Try again
            </Button>
          </div>
        ) : pdf ? (
          <>
            <div className="flex flex-wrap items-center gap-2 py-2">
              <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous page
              </Button>
              <span role="status" className="text-xs">
                Page {page} of {pdf.numPages}
              </span>
              <Button disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}>
                Next page
              </Button>
              <span className="ml-auto flex items-center gap-2">
                <Button
                  aria-label="Zoom out"
                  disabled={zoom <= 0.5}
                  onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
                >
                  −
                </Button>
                <span className="text-xs">{Math.round(zoom * 100)}%</span>
                <Button
                  aria-label="Zoom in"
                  disabled={zoom >= 3}
                  onClick={() => setZoom(Math.min(3, zoom + 0.25))}
                >
                  +
                </Button>
              </span>
            </div>
            <div ref={box} className="min-h-0 flex-1 overflow-auto">
              <div className="relative w-fit">
                <canvas ref={canvas} aria-label={`${copy.label}, page ${page}`} />
                <div ref={text} className="textLayer absolute left-0 top-0" />
              </div>
            </div>
          </>
        ) : (
          <p role="status" className="py-6 text-sm">
            Fetching this copy from {copy.host || 'the publisher'}…
          </p>
        )}
      </section>
    </div>
  )
}
