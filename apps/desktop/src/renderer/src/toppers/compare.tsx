import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, getDocumentFile } from '../api/client'
import { Button } from '../components/ui/button'
import { pdfjsEngine } from '../reader/pdfjs-engine'
import type { PdfDocHandle } from '../reader/pdf-engine'
import { field, type TopperCopy } from './shared'

type Attempt = components['schemas']['MainsAttemptSummary']
type Answer = components['schemas']['MainsAttemptOut']

function CopyPages({ copy }: { copy: TopperCopy }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<PdfDocHandle>()
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const id = copy.document_id

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | undefined
    ;(async () => {
      if (id == null) return
      const file = await getDocumentFile(id)
      const opened = await pdfjsEngine.open(
        Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))
      )
      if (!alive) return opened.destroy()
      handle = opened
      setPdf(opened)
    })().catch(() => alive && setError('This PDF could not be opened. Was the file moved?'))
    return () => {
      alive = false
      handle?.destroy()
    }
  }, [id])

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!pdf || !canvas.current || !text.current) return
      const sheet = await pdf.getPage(page)
      if (!alive || !canvas.current || !text.current) return
      const width = box.current?.clientWidth ?? 0
      await sheet.render(canvas.current, text.current, width > 48 ? width / sheet.baseWidth : 1)
    })().catch(() => undefined) // A newer page replaced this one.
    return () => {
      alive = false
    }
  }, [pdf, page])

  if (error) return <p role="alert">{error}</p>
  return (
    <div>
      {pdf ? (
        <div className="flex items-center gap-2">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous page
          </Button>
          <span role="status" className="text-xs">
            Page {page} of {pdf.numPages}
          </span>
          <Button disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}>
            Next page
          </Button>
        </div>
      ) : (
        <p role="status">Opening the PDF…</p>
      )}
      <div ref={box} className="mt-2 max-h-[80vh] overflow-auto">
        <div className="relative w-fit">
          <canvas ref={canvas} aria-label={`${copy.label}, page ${page}`} />
          <div ref={text} className="textLayer absolute left-0 top-0" />
        </div>
      </div>
    </div>
  )
}

export function Compare({ copy }: { copy: TopperCopy }): React.JSX.Element {
  const [attempts, setAttempts] = useState<Attempt[]>()
  const [answer, setAnswer] = useState<Answer>()
  const [error, setError] = useState('')
  const asked = useRef(0)

  useEffect(() => {
    let alive = true
    api<Attempt[]>('GET', '/mains/attempts').then(
      (all) => alive && setAttempts(all.filter((a) => a.status === 'submitted')),
      () => alive && setError('Could not load your answers. Close this and try again.')
    )
    return () => {
      alive = false
    }
  }, [])

  async function pick(id: string): Promise<void> {
    const mine = ++asked.current
    setAnswer(undefined)
    setError('')
    if (!id) return
    try {
      const found = await api<Answer>('GET', `/mains/attempts/${id}`)
      if (mine === asked.current) setAnswer(found)
    } catch {
      if (mine === asked.current) setError('Could not load that answer. Try again.')
    }
  }

  return (
    <section aria-label={`Compare with ${copy.label}`} className="mt-3 space-y-3 text-sm">
      <p className="text-xs text-muted">
        For reading side by side. No marks are given, and nothing leaves this computer.
      </p>
      {attempts?.length === 0 ? (
        <p>Submit an answer in Mains practice first. Then it can stand beside this copy.</p>
      ) : (
        <label className="block">
          Your submitted answer
          <select className={field} defaultValue="" onChange={(e) => void pick(e.target.value)}>
            <option value="">Pick one</option>
            {attempts?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.prompt.length > 110 ? `${a.prompt.slice(0, 110)}…` : a.prompt}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        <div className="min-w-0">
          <h4 className="font-semibold">Your answer</h4>
          {answer && (
            <>
              <p className="text-xs text-muted">
                {answer.word_count} words · {answer.prompt}
              </p>
              <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{answer.answer}</p>
            </>
          )}
        </div>
        <div className="min-w-0">
          <h4 className="font-semibold">Topper&apos;s copy</h4>
          <CopyPages copy={copy} />
        </div>
      </div>
    </section>
  )
}
