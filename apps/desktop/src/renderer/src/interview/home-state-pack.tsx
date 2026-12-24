import { useEffect, useRef, useState } from 'react'
import { api, listChunks, listDocuments, type ChunkInfo } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { recheckPassage, type CheckedPassage } from '../reader/checked-source'
import {
  buildHomeStatePack,
  validHomePassage,
  type HomeInput,
  type HomePack
} from './home-state-pack-model'

const field = 'mt-1 w-full rounded border border-line bg-surface p-2 text-sm'
const empty: HomeInput = { area: '', theme: '', claim: '' }
type Doc = { id: number; title: string; page_count: number }
type Evidence = { title: string; passage: CheckedPassage }
type Result = { pack: HomePack; source: Evidence | null }
const docIdValid = (n: number): boolean => Number.isSafeInteger(n) && n > 0

export function HomeStateInterviewPack(): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <p className="text-sm text-muted">
        Home-state practice cleared pending privacy verification.
      </p>
    )
  return <HomeStateCurrent key={privacyRevision} />
}

function HomeStateCurrent(): React.JSX.Element {
  const { requestReader } = useGate()
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState<HomeInput>(empty)
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [doc, setDoc] = useState(0)
  const [page, setPage] = useState('1')
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [candidate, setCandidate] = useState<Evidence | null>(null)
  const [approved, setApproved] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const seq = useRef(0),
    lock = useRef(false)
  useEffect(
    () => () => {
      seq.current++
    },
    []
  )
  function clearSource(): void {
    setCandidate(null)
    setApproved(false)
    setResult(null)
  }
  function clear(): void {
    seq.current++
    lock.current = false
    setBusy(false)
    setInput(empty)
    setDocs(null)
    setDoc(0)
    setPage('1')
    setChunks([])
    clearSource()
    setMessage('')
  }
  async function run(action: (alive: () => boolean) => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    const id = ++seq.current,
      alive = (): boolean => seq.current === id
    setBusy(true)
    setMessage('')
    try {
      await action(alive)
    } catch {
      if (alive()) {
        clearSource()
        setMessage(
          'Exact local source unavailable or changed. No source text shown. You may build a prompt-only pack.'
        )
      }
    } finally {
      if (alive()) {
        lock.current = false
        setBusy(false)
      }
    }
  }
  function update(key: keyof HomeInput, value: string): void {
    setInput((old) => ({ ...old, [key]: value }))
    setResult(null)
    setApproved(false)
    setMessage('')
  }
  const selected = docs?.find((d) => d.id === doc)
  const parsedPage = /^[1-9]\d*$/.test(page) ? Number(page) : 0
  const validPage = !!selected && docIdValid(parsedPage) && parsedPage <= selected.page_count
  const possible = buildHomeStatePack(input)
  async function build(): Promise<void> {
    const pack = buildHomeStatePack(input)
    if (!pack || busy) return
    setResult(null)
    if (!candidate || !approved) {
      setCandidate(null)
      setApproved(false)
      setResult({ pack, source: null })
      return
    }
    const expected = candidate
    setCandidate(null)
    setApproved(false)
    await run(async (alive) => {
      try {
        const passage = await recheckPassage(expected.passage)
        if (alive()) setResult({ pack, source: { title: expected.title, passage } })
      } catch {
        if (alive()) {
          setResult({ pack, source: null })
          setMessage('Selected passage changed; prompt-only pack. No source text shown.')
        }
      }
    })
  }
  return (
    <Card role="region" aria-label="Home-state interview pack" className="space-y-3">
      <Button
        aria-expanded={open}
        onClick={() => {
          clear()
          setOpen(!open)
        }}
      >
        {open ? 'Close and clear home-state practice' : 'Open home-state interview pack'}
      </Button>
      {open && (
        <>
          <h2 className="font-semibold">Home-state and district rehearsal</h2>
          <p className="text-sm text-muted">
            Use a public state or district and a short issue theme, never your personal address,
            contact or application details. Claim and answers stay in this screen only; no model,
            recording, saving or scoring.
          </p>
          <label className="block text-sm">
            Public state or district
            <input
              autoComplete="off"
              spellCheck={false}
              className={field}
              maxLength={80}
              value={input.area}
              disabled={busy}
              onChange={(e) => update('area', e.target.value)}
            />
          </label>
          <label className="block text-sm">
            Local issue or theme
            <input
              autoComplete="off"
              spellCheck={false}
              className={field}
              maxLength={100}
              value={input.theme}
              disabled={busy}
              onChange={(e) => update('theme', e.target.value)}
            />
          </label>
          <label className="block text-sm">
            My short claim (optional, not fact-checked)
            <textarea
              autoComplete="off"
              spellCheck={false}
              className={field}
              maxLength={360}
              rows={2}
              value={input.claim}
              disabled={busy}
              onChange={(e) => update('claim', e.target.value)}
            />
          </label>
          {!possible && (
            <p className="text-xs text-muted">
              Enter a readable area and issue. Keep fields short and omit contact details, URLs and
              long identifier numbers.
            </p>
          )}
          <div className="space-y-2 border border-line rounded p-2">
            <p className="text-sm">
              Optional local source: choose one authorized PDF paragraph and explicitly recheck it.
              Local text does not establish your claim as true.
            </p>
            {docs === null ? (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async (alive) => {
                    const all = await listDocuments()
                    if (!Array.isArray(all)) throw Error('Bad document list')
                    // Project metadata only; never keep file paths or private document bodies.
                    const available = all
                      .filter(
                        (d) =>
                          docIdValid(d.id) &&
                          !d.scanned &&
                          typeof d.page_count === 'number' &&
                          docIdValid(d.page_count) &&
                          typeof d.title === 'string'
                      )
                      .slice(0, 500)
                      .map((d) => ({
                        id: d.id,
                        title: d.title.slice(0, 200),
                        page_count: d.page_count as number
                      }))
                    if (alive()) setDocs(available)
                  })
                }
              >
                Choose an optional local source
              </Button>
            ) : (
              <>
                <p className="text-xs text-muted">
                  Up to 500 local indexed PDFs shown; no external search.
                </p>
                <label className="block text-sm">
                  Local document
                  <select
                    className={field}
                    value={doc}
                    disabled={busy}
                    onChange={(e) => {
                      setDoc(Number(e.target.value))
                      setPage('1')
                      setChunks([])
                      clearSource()
                    }}
                  >
                    <option value={0}>Select a document</option>
                    {docs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>
                {docs.length === 0 && (
                  <p className="text-sm text-muted">
                    No local indexed text PDFs. Prompt-only practice remains available.
                  </p>
                )}
                {!!selected && (
                  <>
                    <label className="block text-sm">
                      PDF page
                      <input
                        className={field}
                        type="number"
                        min={1}
                        max={selected.page_count}
                        value={page}
                        disabled={busy}
                        onChange={(e) => {
                          setPage(e.target.value)
                          setChunks([])
                          clearSource()
                        }}
                      />
                    </label>
                    <Button
                      disabled={!validPage || busy}
                      onClick={() =>
                        void run(async (alive) => {
                          clearSource()
                          setChunks([])
                          const rows = await listChunks(doc, parsedPage)
                          if (
                            !Array.isArray(rows) ||
                            rows.some((c) => !docIdValid(c.id) || c.page !== parsedPage)
                          )
                            throw Error('Bad paragraph list')
                          // Exact preview is required before displaying text. Only locator buttons here.
                          if (alive()) setChunks(rows.slice(0, 80))
                        })
                      }
                    >
                      Load paragraph locators
                    </Button>
                    {chunks.length > 0 && (
                      <p className="text-xs text-muted">
                        Up to 80 paragraph locators. Preview one to see verified local text.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {chunks.map((c) => (
                        <Button
                          key={c.id}
                          disabled={busy}
                          onClick={() =>
                            void run(async (alive) => {
                              clearSource()
                              const p = await api<CheckedPassage>(
                                'POST',
                                '/opinions/source-preview',
                                { document_id: doc, chunk_id: c.id }
                              )
                              if (!validHomePassage(p, doc, c)) throw Error('Source mismatch')
                              if (alive()) setCandidate({ title: selected.title, passage: p })
                            })
                          }
                        >
                          Preview paragraph {c.ordinal + 1}
                        </Button>
                      ))}
                    </div>
                  </>
                )}
                <Button
                  disabled={busy}
                  onClick={() => {
                    setDocs(null)
                    setDoc(0)
                    setPage('1')
                    setChunks([])
                    clearSource()
                  }}
                >
                  Remove local source selection
                </Button>
              </>
            )}
            {!busy && candidate && (
              <div className="space-y-2">
                <p className="text-xs text-muted">
                  Exact local excerpt preview, not factual validation · {candidate.title} · page{' '}
                  {candidate.passage.page}
                </p>
                <blockquote className="whitespace-pre-wrap break-words text-sm">
                  {candidate.passage.quote}
                </blockquote>
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={approved}
                    onChange={(e) => {
                      setApproved(e.target.checked)
                      setResult(null)
                    }}
                  />{' '}
                  Use this exact local excerpt for my private rehearsal (rechecked before use)
                </label>
              </div>
            )}
          </div>
          <Button variant="primary" disabled={!possible || busy} onClick={() => void build()}>
            {candidate && approved
              ? 'Build with rechecked local excerpt'
              : 'Build prompt-only practice pack'}
          </Button>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          {result && (
            <section aria-label="Home-state practice questions" className="space-y-3">
              <h3 className="font-semibold">
                {result.pack.area} · {result.pack.theme}
              </h3>
              <p className="text-xs text-muted">
                Original deterministic rehearsal prompts, not predicted interview questions.
              </p>
              {result.pack.claim && (
                <p className="break-words text-sm">
                  <strong>My claim (owner-authored, not verified):</strong> {result.pack.claim}
                </p>
              )}
              {!busy && result.source ? (
                <div className="space-y-2 border border-line rounded p-2">
                  <p className="text-xs text-muted">
                    Rechecked exact local excerpt · {result.source.title}, page{' '}
                    {result.source.passage.page}. It does not establish the claim as true.
                  </p>
                  <blockquote className="whitespace-pre-wrap break-words text-sm">
                    {result.source.passage.quote}
                  </blockquote>
                  <p className="text-xs break-all text-muted">
                    Passage digest {result.source.passage.source_digest}
                  </p>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async (alive) => {
                        const current = result.source
                        if (!current) return
                        setResult({ pack: result.pack, source: null })
                        try {
                          const checked = await recheckPassage(current.passage)
                          if (alive()) {
                            clear()
                            setOpen(false)
                            requestReader({
                              documentId: checked.document_id,
                              page: checked.page,
                              citation: checked
                            })
                          }
                        } catch {
                          if (alive())
                            setMessage(
                              'Reader source changed or is unavailable; prompt-only pack. No source text shown.'
                            )
                        }
                      })
                    }
                  >
                    Recheck and open in Reader
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted">Prompt only: no current source evidence shown.</p>
              )}
              <ol className="space-y-3 list-decimal pl-5">
                {result.pack.questions.map((q, i) => (
                  <li key={q}>
                    {q}
                    <label className="block text-sm mt-1">
                      Private home-state draft {i + 1}
                      <textarea
                        key={q}
                        className={field}
                        rows={2}
                        maxLength={1000}
                        autoComplete="off"
                        spellCheck={false}
                      />
                    </label>
                  </li>
                ))}
              </ol>
              <Button disabled={busy} onClick={() => clear()}>
                Clear home-state pack and drafts
              </Button>
            </section>
          )}
        </>
      )}
    </Card>
  )
}
