import { useState } from 'react'
import {
  ApiError,
  comparePyqSources,
  findPyqSources,
  getPyqQuestion,
  removePyqSource,
  savePyqSource,
  type PyqSource,
  type PyqSourceComparison,
  type PyqSources
} from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { SplitView, type SplitQuestion } from '../reader/split-view/split-view'

export function SourcePanel({ questionId }: { questionId: string }): React.JSX.Element | null {
  const { annotationsLocked, privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (annotationsLocked || privacyPending || privacyUncertain) return null
  return (
    <ActiveSourcePanel
      key={JSON.stringify([privacyRevision, questionId])}
      questionId={questionId}
    />
  )
}

function ActiveSourcePanel({ questionId }: { questionId: string }): React.JSX.Element {
  const [sources, setSources] = useState<PyqSources | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [comparison, setComparison] = useState<PyqSourceComparison | null>(null)
  const [split, setSplit] = useState<{
    comparison: PyqSourceComparison
    question: SplitQuestion
  } | null>(null)
  const { requestReader } = useGate()

  function reason(error: unknown): string {
    if (error instanceof ApiError) {
      const detail = (error.body as { detail?: unknown } | null)?.detail
      if (typeof detail === 'string') return detail
    }
    return 'Could not load local passages. Is the local service running?'
  }

  async function run(request: () => Promise<PyqSources>): Promise<void> {
    setBusy(true)
    setError(null)
    setComparison(null)
    try {
      const next = await request()
      setSources(next)
      setSelected((prev) => prev.filter((id) => next.saved.some((p) => p.chunk_id === id)))
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  async function compare(): Promise<void> {
    setBusy(true)
    setError(null)
    setComparison(null)
    try {
      setComparison(await comparePyqSources(questionId, selected))
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  async function sideBySide(shown: PyqSourceComparison): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const { year, stem } = await getPyqQuestion(questionId)
      setSplit({
        comparison: shown,
        question: { year, stem, tags: shown.tags.map((tag) => tag.title) }
      })
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  const visualOpen = split !== null && split.comparison === comparison

  function passage(source: PyqSource, saved: boolean): React.JSX.Element {
    return (
      <li key={source.chunk_id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
        <p className="font-semibold">
          {source.title} · Page {source.page}
        </p>
        {saved && <p className="text-sm text-muted">You saved this passage.</p>}
        {saved && (sources?.saved.length ?? 0) >= 2 && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-label={`Compare ${source.title}, page ${source.page}`}
              checked={selected.includes(source.chunk_id)}
              disabled={busy || (!selected.includes(source.chunk_id) && selected.length >= 3)}
              onChange={(e) => {
                const checked = e.target.checked
                setComparison(null)
                setSelected((prev) =>
                  checked ? [...prev, source.chunk_id] : prev.filter((id) => id !== source.chunk_id)
                )
              }}
            />
            Include in comparison
          </label>
        )}
        <p className="whitespace-pre-wrap">{source.text}</p>
        <p className="text-xs text-muted">Matched words: {source.matched_terms.join(', ')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => requestReader({ documentId: source.document_id, page: source.page })}
          >
            Open page {source.page}
          </Button>
          {saved ? (
            <Button
              disabled={busy}
              onClick={() => void run(() => removePyqSource(questionId, source.chunk_id))}
            >
              Remove passage
            </Button>
          ) : (
            <Button
              disabled={busy}
              onClick={() => void run(() => savePyqSource(questionId, source.chunk_id))}
            >
              Save passage
            </Button>
          )}
        </div>
      </li>
    )
  }

  return (
    <section aria-label="Local reading sources" aria-busy={busy} className="flex flex-col gap-3">
      <h3 className="text-lg font-semibold">Local reading sources</h3>
      <p className="text-sm text-muted">
        Lexical match, not an answer. These suggestions use words from the question text and search
        your imported PDFs on this device.
      </p>
      <div>
        <Button onClick={() => void run(() => findPyqSources(questionId))} disabled={busy}>
          {busy ? 'Working…' : 'Find local passages'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {sources && sources.saved.length + sources.suggestions.length === 0 && !error && (
        <p role="status" className="text-sm text-muted">
          No matching passages yet. Try adding a relevant PDF with selectable text in Study.
        </p>
      )}
      {!visualOpen && sources && sources.saved.length + sources.suggestions.length > 0 && (
        <ul aria-label="Matched passages" className="flex flex-col gap-2">
          {sources.saved.map((source) => passage(source, true))}
          {sources.suggestions.map((source) => passage(source, false))}
        </ul>
      )}
      {sources && sources.saved.length >= 2 && (
        <div>
          <Button disabled={busy || selected.length < 2} onClick={() => void compare()}>
            Compare selected passages
          </Button>
        </div>
      )}
      {comparison && (
        <section aria-label="Saved source comparison" className="flex flex-col gap-3">
          <h4 className="font-semibold">Saved source comparison</h4>
          <p className="text-sm text-muted">
            {comparison.year} ·{' '}
            {comparison.tags.map((tag) => tag.title).join(', ') || 'No accepted tags'}
          </p>
          <p className="text-sm text-muted">
            Indexed excerpts from the editions you saved. Open the cited page in the Reader to see
            the full context.
          </p>
          {split?.comparison === comparison ? (
            <SplitView
              panes={comparison.passages.map((p) => ({
                key: p.chunk_id,
                document_id: p.document_id,
                page: p.page,
                title: p.title,
                quote: p.text,
                book_sha256: p.book_sha256
              }))}
              question={split.question}
              onClose={() => {
                setSplit(null)
                setComparison(null)
                setSources(null)
                setSelected([])
              }}
            />
          ) : (
            <div>
              <Button disabled={busy} onClick={() => void sideBySide(comparison)}>
                View pages side by side
              </Button>
            </div>
          )}
          {split?.comparison !== comparison && (
            <div
              className={`grid gap-3 ${comparison.passages.length === 3 ? 'lg:grid-cols-3' : 'sm:grid-cols-2'}`}
            >
              {comparison.passages.map((p) => (
                <Card key={p.chunk_id} className="flex min-w-0 flex-col gap-2">
                  <h5 className="font-semibold">
                    {p.title} · Page {p.page}
                  </h5>
                  <p className="text-xs text-muted">
                    Imported file fingerprint:{' '}
                    <code title={p.book_sha256}>{p.book_sha256.slice(0, 12)}…</code>
                  </p>
                  <blockquote className="whitespace-pre-wrap border-l-2 border-line pl-3 text-sm">
                    {p.text}
                  </blockquote>
                  <div className="mt-auto">
                    <Button
                      onClick={() => requestReader({ documentId: p.document_id, page: p.page })}
                    >
                      Open {p.title}, page {p.page}
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}
    </section>
  )
}
