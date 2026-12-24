import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { scanDecoders } from '../lib/pdf-decoders'
import type { PdfEngine } from './pdf-engine'

/** Real engine on pdf.js (Apache-2.0). pdf.js is imported lazily so unit tests never load it. */
export const pdfjsEngine: PdfEngine = {
  async open(data) {
    const pdfjs = await import('pdfjs-dist')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const task = pdfjs.getDocument({ data, ...scanDecoders() })
    const doc = await task.promise
    // The reader draws every page on one canvas, and PDF.js refuses a second render there until
    // the previous one has settled. Large scans are slow enough to be overtaken by a page turn.
    let running: { cancel: () => void; settled: Promise<unknown> } | null = null
    let latest = 0
    return {
      numPages: doc.numPages,
      destroy: () => void task.destroy(),
      getPage: async (n) => {
        const page = await doc.getPage(n)
        return {
          baseWidth: page.getViewport({ scale: 1 }).width,
          render: async (canvas, textLayer, scale) => {
            const request = ++latest
            running?.cancel()
            await running?.settled
            if (request !== latest) throw new Error('A newer page replaced this one.')
            const viewport = page.getViewport({ scale })
            const ratio = window.devicePixelRatio || 1
            canvas.width = Math.floor(viewport.width * ratio)
            canvas.height = Math.floor(viewport.height * ratio)
            canvas.style.width = `${Math.floor(viewport.width)}px`
            canvas.style.height = `${Math.floor(viewport.height)}px`
            textLayer.replaceChildren()
            textLayer.style.width = canvas.style.width
            textLayer.style.height = canvas.style.height
            textLayer.style.setProperty(
              '--total-scale-factor',
              String(viewport.scale * viewport.userUnit)
            )
            const task = page.render({
              canvas,
              viewport,
              transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0]
            })
            // The text layer is shared too, so a page counts as settled only after both parts.
            let layer: { cancel: () => void; render: () => Promise<unknown> } | null = null
            const drawing = (async () => {
              await task.promise
              if (request !== latest) return
              layer = new pdfjs.TextLayer({
                textContentSource: page.streamTextContent(),
                container: textLayer,
                viewport
              })
              await layer.render()
            })()
            const mine = {
              cancel: () => {
                task.cancel()
                layer?.cancel()
              },
              settled: drawing.catch(() => undefined)
            }
            running = mine
            try {
              await drawing
            } finally {
              if (running === mine) running = null
            }
          }
        }
      }
    }
  }
}
