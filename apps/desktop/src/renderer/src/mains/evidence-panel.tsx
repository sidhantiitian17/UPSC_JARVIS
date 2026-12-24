import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'

type Citation = components['schemas']['MainsEvidenceOut']
type Selection = components['schemas']['EvidenceSelection']
type Review = components['schemas']['EvidenceReview']

function CitationReview({
  item,
  busy,
  save
}: {
  item: Citation
  busy: boolean
  save: (body: Review) => void
}): React.JSX.Element {
  const [judgement, setJudgement] = useState<Review['judgement']>(
    item.judgement ?? 'needs-checking'
  )
  const [note, setNote] = useState(item.note ?? '')
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md bg-surface-2 p-2 text-sm">
      <p className="text-muted">
        Your private assessment of this passage, not an AI verdict or a practice score.
      </p>
      {item.judgement && <p role="status">Saved owner assessment: {item.judgement}</p>}
      <label className="flex flex-col gap-1">
        Your assessment
        <select
          value={judgement}
          disabled={busy}
          className="rounded border border-line bg-app-bg p-1"
          onChange={(event) => setJudgement(event.target.value as Review['judgement'])}
        >
          <option value="needs-checking">Needs checking</option>
          <option value="supports">Supports</option>
          <option value="contradicts">Contradicts</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Private evidence note
        <textarea
          className="rounded border border-line bg-app-bg p-1"
          rows={2}
          value={note}
          maxLength={300}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <Button
        type="button"
        disabled={busy}
        onClick={() =>
          save({
            review_revision: item.review_revision,
            judgement,
            note,
            confirm: true
          })
        }
      >
        Save my evidence assessment
      </Button>
    </div>
  )
}

export function EvidencePanel({ attemptId }: { attemptId: number }): React.JSX.Element {
  const path = `/mains/attempts/${attemptId}/evidence`
  const { requestReader } = useGate()
  const [citations, setCitations] = useState<Citation[] | null>(null)
  const [candidates, setCandidates] = useState<Selection[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<string | null>(null)

  const run = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : 'Could not change your local citations.')
    } finally {
      setBusy(false)
    }
  }

  const load = (): void => {
    void run(async () => setCitations(await api<Citation[]>('GET', path)))
  }

  const find = (): void => {
    if (query.trim().length < 2) return
    void run(async () =>
      setCandidates(await api<Selection[]>('POST', `${path}/search`, { q: query }))
    )
  }

  const keep = (selection: Selection): void => {
    void run(async () => {
      const item = await api<Citation>('POST', path, { ...selection, confirm: true })
      setCitations((old) => [...(old ?? []).filter((citation) => citation.id !== item.id), item])
    })
  }

  const invalidate = (id: string): void => {
    // Never continue displaying a judgement after a failed evidence recheck.
    setCitations((old) =>
      (old ?? []).map((item) =>
        item.id === id
          ? {
              ...item,
              edition_status: 'needs-check',
              excerpt: null,
              judgement: null,
              note: null
            }
          : item
      )
    )
  }

  const check = (id: string): void => {
    void run(async () => {
      invalidate(id)
      const item = await api<Citation>('POST', `${path}/${id}/verify`)
      setCitations((old) => (old ?? []).map((citation) => (citation.id === id ? item : citation)))
    })
  }

  const saveReview = (id: string, body: Review): void => {
    void run(async () => {
      try {
        const updated = await api<Citation>('PUT', `${path}/${id}/review`, body)
        setCitations((old) => (old ?? []).map((item) => (item.id === id ? updated : item)))
      } catch (failure) {
        invalidate(id)
        throw failure
      }
    })
  }

  const remove = (id: string): void => {
    void run(async () => {
      await api<null>('DELETE', `${path}/${id}?confirm=yes`)
      setCitations((old) => (old ?? []).filter((citation) => citation.id !== id))
      setConfirm(null)
    })
  }

  return (
    <section className="mt-4 rounded-lg border border-line p-3" aria-label="Local answer citations">
      <h3 className="font-semibold">Local answer citations</h3>
      <p className="mt-1 text-sm text-muted">
        Attach a passage you chose from your Library. A citation shows what your PDF says; it does
        not verify or score your answer. Attached passages are not included in AI feedback requests.
      </p>
      {error && (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      {!citations ? (
        <Button type="button" variant="secondary" className="mt-3" disabled={busy} onClick={load}>
          Manage local citations
        </Button>
      ) : (
        <>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              find()
            }}
          >
            <label className="min-w-48 flex-1 text-sm font-medium">
              Search your local Library
              <input
                className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-app-bg px-3"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                maxLength={200}
                placeholder="Enter your own search words"
              />
            </label>
            <Button type="submit" variant="secondary" disabled={busy || query.trim().length < 2}>
              Find local passages
            </Button>
          </form>
          {candidates && candidates.length === 0 && (
            <p className="mt-2 text-sm text-muted">No local passages match those words.</p>
          )}
          {candidates && candidates.length > 0 && (
            <ul className="mt-3 space-y-2" aria-label="Available local passages">
              {candidates.map((item) => (
                <li key={item.chunk_id} className="rounded-lg border border-line p-3">
                  <p className="text-sm font-semibold">
                    {item.document_title} · page {item.page}
                  </p>
                  <blockquote className="my-2 whitespace-pre-wrap break-words text-sm text-muted">
                    {item.excerpt}
                  </blockquote>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => keep(item)}
                    disabled={
                      busy || citations.some((citation) => citation.chunk_id === item.chunk_id)
                    }
                  >
                    Attach this passage
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {citations.length > 0 && (
            <ul className="mt-3 space-y-2" aria-label="Saved citations">
              {citations.map((item) => (
                <li key={item.id} className="rounded-lg border border-line p-3">
                  <p className="text-sm font-semibold">
                    {item.document_title} · page {item.page}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {item.edition_status === 'verified-local-edition'
                      ? 'Exact local edition checked'
                      : item.edition_status === 'unresolved'
                        ? 'Unresolved: original local passage unavailable'
                        : 'Check the original edition to show the quote'}
                    {' · '}
                    <span title={item.document_sha256}>
                      PDF edition {item.document_sha256.slice(0, 12)}…
                    </span>
                  </p>
                  {item.excerpt && (
                    <blockquote className="my-2 whitespace-pre-wrap break-words text-sm text-muted">
                      {item.excerpt}
                    </blockquote>
                  )}
                  {item.edition_status === 'verified-local-edition' && (
                    <CitationReview
                      key={`${item.id}:${item.review_revision}`}
                      item={item}
                      busy={busy}
                      save={(body) => saveReview(item.id, body)}
                    />
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {confirm === item.id ? (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={busy}
                          onClick={() => remove(item.id)}
                        >
                          Remove citation, keep answer
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setConfirm(null)}
                        >
                          Keep citation
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => check(item.id)}
                        >
                          Check cited edition
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={item.edition_status !== 'verified-local-edition'}
                          onClick={() =>
                            requestReader({ documentId: item.document_id, page: item.page })
                          }
                        >
                          Open local page {item.page}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setConfirm(item.id)}
                        >
                          Remove citation
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
