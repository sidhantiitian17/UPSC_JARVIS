import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'

type Receipt = {
  document_id: number
  page: number
  status: 'unbound' | 'pending-check' | 'owner-reviewed'
  revision: string
  text?: string | null
}
type Search = {
  status: 'verified-edition' | 'pending-check'
  hits: { document_id: number; page: number; matching_line: string | null }[]
  more: boolean
}

export function ScannedTranscript({
  documentId,
  page,
  bookSha256,
  machineSuggestion,
  onOpenPage
}: {
  documentId: number
  page: number
  bookSha256: string
  machineSuggestion: string | null
  onOpenPage?: (page: number) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [draft, setDraft] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [removeConfirmed, setRemoveConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Search | null>(null)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current += 1
    },
    []
  )
  const key = { document_id: documentId, page }
  const proof = { ...key, book_sha256: bookSha256, confirmed: true }

  async function run(operation: (nonce: number) => Promise<void>): Promise<void> {
    const nonce = ++generation.current
    setBusy(true)
    setMessage('')
    try {
      await operation(nonce)
    } catch {
      if (nonce === generation.current)
        setMessage('Local transcript or edition unavailable. Reload before saving.')
    } finally {
      if (nonce === generation.current) setBusy(false)
    }
  }
  function validate(row: Receipt): boolean {
    return (
      row.document_id === documentId &&
      row.page === page &&
      /^[0-9a-f]{64}$/.test(row.revision) &&
      ['unbound', 'pending-check', 'owner-reviewed'].includes(row.status) &&
      (row.status === 'owner-reviewed'
        ? typeof row.text === 'string' && row.text.length <= 16000
        : row.text == null)
    )
  }
  function load(): void {
    setOpen(true)
    setDraft('')
    setReceipt(null)
    setConfirmed(false)
    setRemoveConfirmed(false)
    void run(async (nonce) => {
      const row = await api<Receipt>('POST', '/library/transcripts/read', proof)
      if (nonce !== generation.current) return
      if (!validate(row)) throw new Error('Wrong transcript receipt')
      setReceipt(row)
      setDraft(row.status === 'owner-reviewed' ? (row.text ?? '') : '')
      if (row.status === 'pending-check')
        setMessage(
          'Saved transcript pending: current edition could not be rechecked. Text hidden; you may remove the old record.'
        )
    })
  }
  function close(): void {
    generation.current += 1
    setOpen(false)
    setReceipt(null)
    setDraft('')
    setConfirmed(false)
    setRemoveConfirmed(false)
    setBusy(false)
    setMessage('')
    setResults(null)
    setQuery('')
  }
  function save(): void {
    if (!receipt || !confirmed || !draft.trim()) return
    const chosen = draft
    void run(async (nonce) => {
      const row = await api<Receipt>('PUT', '/library/transcripts', {
        ...proof,
        expected_revision: receipt.revision,
        text: chosen
      })
      if (nonce !== generation.current) return
      if (!validate(row) || row.status !== 'pending-check') throw new Error('Wrong saved receipt')
      // Keep only owner-entered draft locally; server read remains explicit.
      setReceipt(row)
      setConfirmed(false)
      setRemoveConfirmed(false)
      setResults(null)
      setMessage('Owner-reviewed transcript saved locally. Not an exact native PDF quotation.')
    })
  }
  function remove(): void {
    if (!receipt || !removeConfirmed) return
    void run(async (nonce) => {
      await api('DELETE', '/library/transcripts', {
        ...key,
        confirmed: true,
        expected_revision: receipt.revision
      })
      if (nonce !== generation.current) return
      setReceipt(null)
      setDraft('')
      setConfirmed(false)
      setRemoveConfirmed(false)
      setResults(null)
      setMessage('Removed. Open again to get the new revision.')
    })
  }
  function search(): void {
    if (!query.trim()) return
    setResults(null)
    void run(async (nonce) => {
      const found = await api<Search>('POST', '/library/transcripts/search', {
        document_id: documentId,
        book_sha256: bookSha256,
        confirmed: true,
        query
      })
      if (nonce !== generation.current) return
      if (
        !['verified-edition', 'pending-check'].includes(found.status) ||
        !Array.isArray(found.hits) ||
        found.hits.length > 20 ||
        found.hits.some(
          (hit) =>
            hit.document_id !== documentId ||
            !Number.isSafeInteger(hit.page) ||
            hit.page < 1 ||
            hit.page > 10000 ||
            (hit.matching_line !== null &&
              (typeof hit.matching_line !== 'string' || hit.matching_line.length > 600))
        ) ||
        (found.status === 'pending-check' && found.hits.length > 0)
      )
        throw new Error('Wrong search receipt')
      setResults(found)
    })
  }
  if (!open) return <Button onClick={load}>Open corrected transcript</Button>
  return (
    <section
      aria-label="Private corrected transcript"
      className="mt-2 rounded-lg border border-line p-3"
    >
      <div className="flex gap-2">
        <h3 className="font-semibold">Owner-corrected transcript · Page {page}</h3>
        <Button onClick={close}>Close and discard unsaved text</Button>
      </div>
      <p className="text-xs text-muted">
        Private owner-reviewed text, not a verified native PDF quotation, coverage or study credit.
        Not sent to AI or added to ordinary search.
      </p>
      {receipt && (
        <>
          <label className="block text-sm">
            Corrected transcription
            <textarea
              aria-label="Corrected transcription"
              disabled={busy}
              rows={3}
              maxLength={16000}
              className="block w-full rounded border border-line bg-app-bg p-2"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setConfirmed(false)
              }}
            />
          </label>
          {machineSuggestion && (
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(machineSuggestion)
                setConfirmed(false)
              }}
            >
              Replace unsaved text with machine suggestion
            </Button>
          )}
          <label className="mt-2 block text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => setConfirmed(e.target.checked)}
            />{' '}
            I reviewed this corrected text against the current page.
          </label>
          <div className="flex gap-2">
            <Button disabled={busy || !confirmed || !draft.trim()} onClick={save}>
              Save reviewed transcript
            </Button>
            {receipt.status !== 'unbound' && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={removeConfirmed}
                    disabled={busy}
                    onChange={(e) => setRemoveConfirmed(e.target.checked)}
                  />{' '}
                  Confirm removing the saved transcript.
                </label>
                <Button disabled={busy || !removeConfirmed} onClick={remove}>
                  Remove saved transcript
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {!receipt && !busy && <Button onClick={load}>Reload exact edition</Button>}
      <div className="mt-3 border-t border-line pt-2">
        <label className="block">
          Search reviewed transcripts in this book
          <input
            className="block max-w-full rounded border border-line bg-app-bg p-1"
            maxLength={120}
            disabled={busy}
            value={query}
            aria-label="Search reviewed transcripts in this book"
            onChange={(e) => {
              setQuery(e.target.value)
              setResults(null)
            }}
          />
        </label>
        <Button disabled={busy || !query.trim()} onClick={search}>
          Search this exact book locally
        </Button>
        {results && (
          <div aria-label="Private transcript search results">
            {results.status === 'pending-check' ? (
              <p>Edition pending; no transcript text shown.</p>
            ) : results.hits.length === 0 ? (
              <p>No reviewed transcript matches.</p>
            ) : (
              results.hits.map((hit) => (
                <div key={hit.page}>
                  <Button disabled={!onOpenPage} onClick={() => onOpenPage?.(hit.page)}>
                    Open page {hit.page} (discard unsaved text)
                  </Button>
                  <p className="whitespace-pre-wrap break-words">
                    {hit.matching_line ?? 'Matching reviewed transcript page; open to inspect.'}
                  </p>
                </div>
              ))
            )}
            {results.more && <p>More results exist; narrow the query (20 shown).</p>}
          </div>
        )}
      </div>
      {busy && <p role="status">Checking local transcript…</p>}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
