import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PYQ_BOOKLET_MESSAGES, usePyqBookletText } from '../i18n/screens/pyq-booklet'
import { screenText } from '../i18n/screens/types'
import { scanDecoders } from '../lib/pdf-decoders'

const MAX_PAGES = 300
const MAX_EDGE = 1_800
const MAX_PIXELS = 2_000_000
const MAX_BYTES = 64 * 1024 * 1024
const PREVIEW_TIMEOUT = 15_000
// Official 300 dpi scans reach 8.65 million pixels a page, and PDF.js holds a scaled copy
// beside the full image. A lower budget refuses or silently drops real UPSC pages.
const SCRATCH_PIXELS = 16_000_000
const SCRATCH_EDGE = 4_096

type CanvasBuffer = {
  canvas: HTMLCanvasElement | null
  context: CanvasRenderingContext2D | null
}

// PDF.js allocates intermediate canvases for transparency/images. Bound its
// active scratch allocation separately from the one visible page.
class PreviewCanvasFactory {
  private readonly buffers = new Map<HTMLCanvasElement, number>()
  private pixels = 0

  create(width: number, height: number): CanvasBuffer {
    const canvas = window.document.createElement('canvas')
    const buffer = { canvas, context: null }
    this.reset(buffer, width, height)
    return { canvas, context: canvas.getContext('2d', { willReadFrequently: true }) }
  }

  reset({ canvas }: CanvasBuffer, width: number, height: number): void {
    if (
      !canvas ||
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > SCRATCH_EDGE ||
      height > SCRATCH_EDGE
    )
      throw new Error('Preview canvas limit exceeded.')
    const next = this.pixels - (this.buffers.get(canvas) ?? 0) + width * height
    if (next > SCRATCH_PIXELS) throw new Error('Preview canvas budget exceeded.')
    this.pixels = next
    this.buffers.set(canvas, width * height)
    canvas.width = width
    canvas.height = height
  }

  destroy(buffer: CanvasBuffer): void {
    const { canvas } = buffer
    if (!canvas) return
    this.pixels -= this.buffers.get(canvas) ?? 0
    this.buffers.delete(canvas)
    canvas.width = 0
    canvas.height = 0
    buffer.canvas = null
    buffer.context = null
  }

  getNoAlphaContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Preview canvas unavailable.')
    return context
  }
}

const OPEN_FAILED = 'Could not open this local PDF within preview limits.'
const PAGE_FAILED = 'Could not render this page within local preview limits.'

export default function BookletViewer({
  bytes,
  unverified = false,
  initialPage = 1,
  onPageRendered,
  note
}: {
  bytes: ArrayBuffer
  unverified?: boolean
  initialPage?: number
  onPageRendered?: (page: number) => void
  note?: string
}): React.JSX.Element {
  const { locale } = useLocale()
  const text = usePyqBookletText()
  const localeRef = useRef(locale)
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null)
  const [pageNumber, setPageNumber] = useState(Math.max(1, Math.floor(initialPage)))
  const [failure, setFailure] = useState<'openFailed' | 'pageFailed' | null>(null)
  const [readyPage, setReadyPage] = useState<number | null>(null)
  const stopDocument = useRef<(() => void) | null>(null)
  const slot = useRef<HTMLDivElement>(null)
  // Translate the accessibility label without reopening the checked local bytes
  // or restarting the worker or render task.
  useLayoutEffect(() => {
    localeRef.current = locale
    if (readyPage !== null) {
      const canvas = slot.current?.querySelector('canvas')
      canvas?.setAttribute(
        'aria-label',
        screenText(PYQ_BOOKLET_MESSAGES, locale, unverified ? 'localPage' : 'originalPage', {
          page: readyPage
        })
      )
    }
  }, [locale, readyPage, unverified])

  useEffect(() => {
    let active = true
    let task: PDFDocumentLoadingTask | undefined
    const stop = (): void => {
      active = false
      const previous = task
      task = undefined
      if (previous) void previous.destroy().catch(() => undefined)
    }
    stopDocument.current = stop
    const fail = (): void => {
      if (active) setFailure('openFailed')
      stop()
    }
    const timer = setTimeout(fail, PREVIEW_TIMEOUT)
    async function open(): Promise<void> {
      try {
        if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error(OPEN_FAILED)
        const pdf = await import('pdfjs-dist')
        if (!active) return
        pdf.GlobalWorkerOptions.workerSrc = workerUrl
        // The worker package ships with the app. The document is byte data only;
        // no URL, external font/CMap/WASM URLs, links or executable viewer are supplied.
        // The only exception is the app's own folder of bundled scan decoders.
        task = pdf.getDocument({
          data: new Uint8Array(bytes.slice(0)),
          useWorkerFetch: false,
          ...scanDecoders(),
          isOffscreenCanvasSupported: false,
          isImageDecoderSupported: false,
          CanvasFactory: PreviewCanvasFactory,
          disableFontFace: true,
          useSystemFonts: false,
          enableXfa: false,
          stopAtErrors: true,
          maxImageSize: SCRATCH_PIXELS,
          canvasMaxAreaInBytes: SCRATCH_PIXELS * 4
        })
        const opened = await task.promise
        if (!active) return
        if (
          !Number.isSafeInteger(opened.numPages) ||
          opened.numPages < 1 ||
          opened.numPages > MAX_PAGES
        )
          throw new Error(OPEN_FAILED)
        setPageNumber((current) => Math.min(current, opened.numPages))
        setDocument(opened)
      } catch {
        fail()
      } finally {
        clearTimeout(timer)
      }
    }
    void open()
    return () => {
      clearTimeout(timer)
      if (stopDocument.current === stop) stopDocument.current = null
      stop()
    }
  }, [bytes])

  useEffect(() => {
    if (!document || !slot.current) return
    const container = slot.current
    let active = true
    let render: RenderTask | undefined
    let canvas: HTMLCanvasElement | undefined
    const discard = (): void => {
      canvas?.remove()
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
    }
    const fail = (): void => {
      if (!active) return
      active = false
      render?.cancel()
      discard()
      // Cancelling only a RenderTask does not stop an in-flight getPage/worker.
      stopDocument.current?.()
      setDocument(null)
      setFailure('pageFailed')
    }
    const timer = setTimeout(fail, PREVIEW_TIMEOUT)
    async function draw(): Promise<void> {
      try {
        const pdf = await import('pdfjs-dist')
        if (!active || !document) return
        const page = await document.getPage(pageNumber)
        if (!active) return
        const { width, height } = page.getViewport({ scale: 1 })
        if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
          throw new Error(PAGE_FAILED)
        const scale = Math.min(
          1.5,
          MAX_EDGE / width,
          MAX_EDGE / height,
          Math.sqrt(MAX_PIXELS / width / height)
        )
        const viewport = page.getViewport({ scale })
        const w = Math.floor(viewport.width)
        const h = Math.floor(viewport.height)
        if (
          !Number.isSafeInteger(w) ||
          !Number.isSafeInteger(h) ||
          w < 1 ||
          h < 1 ||
          w > MAX_EDGE ||
          h > MAX_EDGE ||
          w * h > MAX_PIXELS
        )
          throw new Error(PAGE_FAILED)
        canvas = window.document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        canvas.className = 'mx-auto block h-auto max-w-full bg-white'
        canvas.setAttribute('role', 'img')
        render = page.render({ canvas, viewport, annotationMode: pdf.AnnotationMode.DISABLE })
        try {
          await render.promise
        } finally {
          page.cleanup()
        }
        if (!active) return
        canvas.setAttribute(
          'aria-label',
          screenText(
            PYQ_BOOKLET_MESSAGES,
            localeRef.current,
            unverified ? 'localPage' : 'originalPage',
            { page: pageNumber }
          )
        )
        container.replaceChildren(canvas)
        setReadyPage(pageNumber)
        onPageRendered?.(pageNumber)
      } catch {
        fail()
      } finally {
        clearTimeout(timer)
      }
    }
    void draw()
    return () => {
      active = false
      clearTimeout(timer)
      render?.cancel()
      discard()
    }
  }, [document, pageNumber, unverified, onPageRendered])

  const loadingPage = readyPage !== pageNumber
  const status = failure
    ? text(failure)
    : document
      ? loadingPage
        ? text('rendering', { page: pageNumber })
        : text('pageStatus', { page: pageNumber, total: document.numPages })
      : text(unverified ? 'unverifiedOpening' : 'checkedOpening')
  return (
    <section
      aria-label={text(unverified ? 'unverifiedPreview' : 'checkedPreview')}
      className="flex min-w-0 flex-col gap-2"
    >
      <p className="text-sm text-muted">
        {text(unverified ? 'unverifiedNotice' : 'checkedNotice')} {note ?? text('viewerNote')}
      </p>
      {document && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={loadingPage || pageNumber === 1}
            onClick={() => setPageNumber((current) => Math.max(1, current - 1))}
          >
            {text('previous')}
          </Button>
          <Button
            disabled={loadingPage || pageNumber === document.numPages}
            onClick={() => setPageNumber((current) => Math.min(document.numPages, current + 1))}
          >
            {text('next')}
          </Button>
        </div>
      )}
      <p aria-live="polite">{status}</p>
      <div ref={slot} />
    </section>
  )
}
