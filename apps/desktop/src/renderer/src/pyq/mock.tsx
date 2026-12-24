import { useEffect, useRef, useState } from 'react'
import { pdfjsEngine } from '../reader/pdfjs-engine'
import type { PdfDocHandle } from '../reader/pdf-engine'
import type { Attempt, Picks } from './practice-model'

export function Clock({ end, finish }: { end: number; finish: () => void }) {
  const [now, setNow] = useState(Date.now)
  const remaining = Math.max(0, Math.ceil((end - now) / 1000))
  useEffect(() => {
    const handle = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(handle)
  }, [])
  useEffect(() => {
    if (!remaining) finish()
  }, [remaining, finish])
  return <b role="timer">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</b>
}

export function PdfMock({ file, count, minutes, onDone }: {
  file: File
  count: number
  minutes: number
  onDone: (attempt?: Attempt) => void
}) {
  const [doc, setDoc] = useState<PdfDocHandle>()
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [end, setEnd] = useState(0)
  const [picks, setPicks] = useState<Picks>({})
  const canvas = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const ids = Array.from({ length: count }, (_, i) => 'PDF-' + (i + 1))

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | undefined
    file.arrayBuffer().then(bytes => pdfjsEngine.open(new Uint8Array(bytes))).then(pdf => {
      if (!alive) return pdf.destroy()
      handle = pdf
      setDoc(pdf)
    }).catch(() => { if (alive) setError('Unable to open PDF.') })
    return () => { alive = false; handle?.destroy() }
  }, [file])

  useEffect(() => {
    if (!doc) return
    let alive = true
    doc.getPage(page).then(async p => {
      if (alive && canvas.current && layer.current) {
        await p.render(canvas.current, layer.current, 850 / p.baseWidth)
      }
    }).catch(() => { if (alive) setError('Unable to render this page.') })
    return () => { alive = false }
  }, [doc, page])

  function finish(): void {
    onDone({ title: file.name, at: Date.now(), ids, picks, keys: {} })
  }

  return <section className="pyq-practice">
    <header>
      <strong>PDF mock</strong>
      {end ? <><Clock end={end} finish={finish} /><button onClick={finish}>Submit</button></>
        : <><button onClick={() => onDone()}>Cancel</button>
          <button disabled={!doc} onClick={() => setEnd(Date.now() + minutes * 60000)}>
            Start · {minutes} min · {count} questions</button></>}
    </header>
    <p>{error || 'Private answer sheet · no answer key, unscored. Review responses in History.'}</p>
    {doc && <>
      <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      {page} / {doc.numPages}
      <button disabled={page >= doc.numPages} onClick={() => setPage(page + 1)}>Next</button>
      <div className="mock-grid">
        <div key={page}><canvas ref={canvas} /><div ref={layer} hidden /></div>
        <div>{ids.map((id, i) => <div key={id}>{i + 1}
          {['a','b','c','d'].map(c => <button key={c} disabled={!end}
            aria-pressed={picks[id] === c} onClick={() => {
              if (Date.now() >= end) return finish()
              const next = { ...picks }
              if (next[id] === c) delete next[id]
              else next[id] = c
              setPicks(next)
            }}>{c.toUpperCase()}</button>)}
        </div>)}</div>
      </div>
    </>}
  </section>
}
