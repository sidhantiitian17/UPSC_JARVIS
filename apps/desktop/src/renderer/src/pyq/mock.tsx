import { useEffect, useRef, useState } from 'react'
import { SheetReview } from './booklets'
import { officialPicks } from './booklet-keys'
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

export function PdfMock({ file, count, minutes, book, hindi, onDone }: {
  book?: string
  hindi?: boolean
  file: File
  count: number
  minutes: number
  onDone: (attempt?: Attempt) => void
}) {
  const [doc, setDoc] = useState<PdfDocHandle>()
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [study, setStudy] = useState(false)
  const [end, setEnd] = useState(0)
  const [picks, setPicks] = useState<Picks>({})
  const canvas = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const ids = Array.from({ length: count }, (_, i) => (book ?? 'PDF') + '-' + (i + 1))

  useEffect(() => {
    let alive = true
    let handle: PdfDocHandle | undefined
    file.arrayBuffer().then(bytes => pdfjsEngine.open(new Uint8Array(bytes))).then(pdf => {
      if (!alive) return pdf.destroy()
      handle = pdf
      setDoc(pdf)
    }).catch(() => { if (alive) setError('Unable to open PDF. पीडीएफ नहीं खुली।') })
    return () => { alive = false; handle?.destroy() }
  }, [file])

  useEffect(() => {
    if (!doc) return
    let alive = true
    doc.getPage(page).then(async p => {
      if (alive && canvas.current && layer.current) {
        await p.render(canvas.current, layer.current, 850 / p.baseWidth)
      }
    }).catch(() => { if (alive) setError('Unable to render this page. पृष्ठ नहीं खुला।') })
    return () => { alive = false }
  }, [doc, page])

  function finish(): void {
    onDone({ title: file.name, at: Date.now(), ids, picks, keys: book ? officialPicks(book) : {} })
  }

  const tr = (en: string, hi: string): string => hindi ? hi : en
  const scored = book && Object.keys(officialPicks(book)).length > 0

  return <section className="pyq-practice">
    <header>
      <strong>{file.name}</strong>
      {end ? <><Clock end={end} finish={finish} /><button onClick={finish}>{tr('Submit','जमा करें')}</button></>
        : <><button onClick={() => onDone()}>{tr('Back','वापस')}</button>
          {book && <button disabled={!doc} onClick={() => setStudy(!study)}>
            {study ? tr('Close solutions','हल बंद करें') : tr('Study & review','अध्ययन और हल')}</button>}
          <button disabled={!doc || study} onClick={() => setEnd(Date.now() + minutes * 60000)}>
            {tr('Start','शुरू करें')} · {minutes} {tr('min','मिनट')} · {count} {tr('questions','प्रश्न')}</button></>}
    </header>
    <p>{error || (scored ? tr('Series A · UPSC final key · review in History', 'शृंखला A · यूपीएससी की अंतिम कुंजी · इतिहास में समीक्षा करें')
      : tr('Unscored · review responses in History', 'अंक नहीं जुड़ेंगे · इतिहास में उत्तर देखें'))}</p>
    {doc && <>
      <button disabled={page <= 1} onClick={() => setPage(page - 1)}>{tr('Previous','पिछला')}</button>
      <select aria-label={tr('Page','पृष्ठ')} value={page} onChange={e => setPage(+e.target.value)}>
        {Array.from({length: doc.numPages}, (_, i) => <option key={i} value={i+1}>{i+1} / {doc.numPages}</option>)}
      </select>
      <button disabled={page >= doc.numPages} onClick={() => setPage(page + 1)}>{tr('Next','अगला')}</button>
      <div className="mock-grid">
        <div key={page}><canvas ref={canvas} /><div ref={layer} hidden /></div>
        {study ? <div><SheetReview hindi={!!hindi} attempt={{
          ids, picks, keys: {}, at: 0, title: file.name
        }} /></div> : <div>{ids.map((id, i) => <div key={id}>{i + 1}
          {['a','b','c','d'].map(c => <button key={c} disabled={!end}
            aria-pressed={picks[id] === c} onClick={() => {
              if (Date.now() >= end) return finish()
              const next = { ...picks }
              if (next[id] === c) delete next[id]
              else next[id] = c
              setPicks(next)
            }}>{c.toUpperCase()}</button>)}
        </div>)}</div>}
      </div>
    </>}
  </section>
}
