import { useEffect, useId, useRef, useState } from 'react'
import { api, listChunks, listDocuments, type ChunkInfo, type LibraryDocument } from '../api/client'
import { Button } from '../components/ui/button'
import type { CheckedPassage } from '../reader/checked-source'

const path = '/mains/value-bank'
const categories = ['judgment', 'report', 'committee', 'quote', 'stat'] as const
type Category = (typeof categories)[number]
type Attestation = 'unattested' | 'owner-attested'
type Metadata = {
  id: string
  category: Category
  document_id: number
  document_title: string
  page: number
  version: number
  tags: string[]
  attestation: Attestation
  status: 'needs-check'
}
type Reviewed = {
  id: string
  category: Category
  owner_note: string
  version: number
  document_title: string
  passage: CheckedPassage
  tags: string[]
  attestation: Attestation
  attested_at: string | null
  status: 'verified-local-edition'
}
const validTags = (tags: unknown): tags is string[] =>
  Array.isArray(tags) &&
  tags.length <= 8 &&
  tags.every((t) => typeof t === 'string' && /^[a-z0-9][a-z0-9 -]{0,39}$/.test(t))
const field = 'mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm'
const sha = /^[a-f0-9]{64}$/
const positive = (n: number): boolean => Number.isSafeInteger(n) && n > 0
function validPassage(p: CheckedPassage, doc: number, chunk: number): boolean {
  return (
    p.document_id === doc &&
    p.chunk_id === chunk &&
    positive(p.page) &&
    Number.isSafeInteger(p.ordinal) &&
    p.ordinal >= 0 &&
    Number.isSafeInteger(p.char_start) &&
    p.char_start >= 0 &&
    Number.isSafeInteger(p.char_end) &&
    p.char_end > p.char_start &&
    sha.test(p.source_digest) &&
    sha.test(p.book_sha256) &&
    typeof p.quote === 'string' &&
    !!p.quote.trim()
  )
}
function samePassage(a: CheckedPassage, b: CheckedPassage): boolean {
  return (
    [
      'document_id',
      'chunk_id',
      'book_sha256',
      'page',
      'ordinal',
      'char_start',
      'char_end',
      'quote',
      'source_digest'
    ] as const
  ).every((k) => a[k] === b[k])
}

export function ValueBank({
  onInsert,
  disabled = false,
  remaining = 0
}: {
  onInsert?: (text: string) => void
  disabled?: boolean
  remaining?: number
}): React.JSX.Element {
  const labelId = useId()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Metadata[]>([])
  const [docs, setDocs] = useState<LibraryDocument[]>([])
  const [docId, setDocId] = useState(0)
  const [page, setPage] = useState('1')
  const [chunks, setChunks] = useState<ChunkInfo[]>([])
  const [preview, setPreview] = useState<CheckedPassage | null>(null)
  const [review, setReview] = useState<Reviewed | null>(null)
  const [category, setCategory] = useState<Category>('quote')
  const [note, setNote] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [query, setQuery] = useState('')
  const [attestCheck, setAttestCheck] = useState(false)
  const [confirmation, setConfirmation] = useState(false)
  const [remove, setRemove] = useState<Metadata | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const lock = useRef(false)
  const alive = useRef(true)
  const draftCapacity = useRef({ disabled, remaining })
  useEffect(() => {
    draftCapacity.current = { disabled, remaining }
  }, [disabled, remaining])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // Disable the entire fieldset during requests; a second click cannot race confirmation.
  async function run(action: () => Promise<void>): Promise<void> {
    if (lock.current || disabled) return
    lock.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await action()
    } catch {
      if (alive.current) {
        setPreview(null)
        setReview(null)
        setConfirmation(false)
        setError(
          'Could not verify or change this local source. Reload the bank; stale entries can still be deleted.'
        )
      }
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }
  function clearSelection(): void {
    setPreview(null)
    setReview(null)
    setConfirmation(false)
    setRemove(null)
    setNote('')
    setTagsText('')
    setAttestCheck(false)
  }
  async function reload(search = query): Promise<void> {
    const data = await api<Metadata[]>(
      'GET',
      search.trim() ? `${path}?q=${encodeURIComponent(search.trim())}` : path
    )
    if (
      !Array.isArray(data) ||
      data.length > 256 ||
      data.some(
        (x) =>
          !/^[a-f0-9]{32}$/.test(x.id) ||
          !positive(x.document_id) ||
          !positive(x.page) ||
          !Number.isSafeInteger(x.version) ||
          x.version < 1 ||
          !categories.includes(x.category) ||
          !validTags(x.tags) ||
          (x.attestation !== 'unattested' && x.attestation !== 'owner-attested') ||
          x.status !== 'needs-check' ||
          typeof x.document_title !== 'string'
      )
    )
      throw new Error('Bad list')
    setItems(data)
  }
  function validateReview(r: Reviewed, item: Metadata): void {
    if (
      r.id !== item.id ||
      r.version !== item.version ||
      r.status !== 'verified-local-edition' ||
      r.category !== item.category ||
      !positive(r.passage.chunk_id) ||
      r.document_title !== item.document_title ||
      typeof r.owner_note !== 'string' ||
      !validTags(r.tags) ||
      r.attestation !== item.attestation ||
      (r.attestation === 'owner-attested') !== (typeof r.attested_at === 'string') ||
      !r.owner_note.trim() ||
      r.owner_note.length > 1000 ||
      !validPassage(r.passage, item.document_id, r.passage.chunk_id) ||
      r.passage.page !== item.page
    )
      throw new Error('Review mismatch')
  }
  const selectedDoc = docs.find((d) => d.id === docId)
  const pageNumber = Number(page)
  const canRead =
    !!selectedDoc && positive(pageNumber) && pageNumber <= (selectedDoc.page_count ?? 0)
  const insertion = review
    ? `\n\n${review.passage.quote}\n[Source: ${review.document_title}, p. ${review.passage.page}]`
    : ''
  return (
    <section aria-label="Value-addition bank" className="mt-3 border-t border-line pt-3">
      <Button
        type="button"
        variant="secondary"
        aria-expanded={open}
        disabled={busy || disabled}
        onClick={() => {
          clearSelection()
          setChunks([])
          setError('')
          setStatus('')
          setOpen(!open)
          if (!open)
            void run(async () => {
              await reload()
              setDocs(await listDocuments())
            })
        }}
      >
        {open ? 'Close value-addition bank' : 'Open value-addition bank'}
      </Button>
      {open && (
        <fieldset className="mt-3 space-y-3 min-w-0" disabled={busy || disabled}>
          <legend className="font-semibold">Local value-addition bank</legend>
          <p className="text-sm text-muted">
            Keep authorized PDF paragraphs for your own Mains practice. Categories and notes are
            owner labels, not verification of facts or attribution. Nothing is saved or inserted
            without your action.
          </p>
          <Button
            type="button"
            onClick={() => {
              clearSelection()
              void run(() => reload())
            }}
          >
            Reload bank
          </Button>
          <label className="block text-sm">
            Search bank metadata (category, document, tags)
            <input
              aria-label="Search bank metadata"
              className={field}
              maxLength={80}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              clearSelection()
              void run(() => reload(query))
            }}
          >
            Search bank
          </Button>
          <ul className="space-y-2">
            {items.map((item, index) => (
              <li className="min-w-0 rounded-lg border border-line p-3" key={item.id}>
                <div
                  role="group"
                  aria-labelledby={`${labelId}-${item.id}`}
                  data-value-entry-id={item.id}
                >
                  <p id={`${labelId}-${item.id}`} className="text-sm [overflow-wrap:anywhere]">
                    Entry {index + 1} · {item.category} · {item.document_title} · page {item.page} ·
                    needs source check ·{' '}
                    {item.attestation === 'owner-attested'
                      ? 'owner-attested'
                      : 'not owner-attested'}
                    {item.tags.length > 0 ? ` · tags: ${item.tags.join(', ')}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      aria-label={`Review source for entry ${index + 1}: ${item.document_title} page ${item.page}`}
                      onClick={() => {
                        clearSelection()
                        void run(async () => {
                          const r = await api<Reviewed>('GET', `${path}/${item.id}/review`)
                          validateReview(r, item)
                          setReview(r)
                          setCategory(r.category)
                          setNote(r.owner_note)
                          setTagsText(r.tags.join(', '))
                        })
                      }}
                    >
                      Review source
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`Delete entry ${index + 1}: ${item.document_title} page ${item.page}`}
                      onClick={() => {
                        clearSelection()
                        setRemove(item)
                      }}
                    >
                      Delete entry
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {remove && (
            <div className="min-w-0 rounded-lg border border-line p-3 text-sm [overflow-wrap:anywhere]">
              <p>
                Delete saved entry {items.findIndex((item) => item.id === remove.id) + 1} ·{' '}
                {remove.category} · {remove.document_title} · page {remove.page}? This does not
                delete the PDF or edit your answer.
              </p>
              <Button
                type="button"
                variant="danger"
                onClick={() =>
                  void run(async () => {
                    await api('DELETE', `${path}/${remove.id}`, {
                      version: remove.version,
                      confirmed: true
                    })
                    clearSelection()
                    await reload()
                    setStatus('Entry deleted.')
                  })
                }
              >
                Confirm delete bank entry
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRemove(null)}>
                Cancel deletion
              </Button>
            </div>
          )}
          <div className="min-w-0 space-y-2 rounded-lg border border-line p-3 [overflow-wrap:anywhere]">
            <h4 className="font-semibold">Add a PDF paragraph</h4>
            <label className="block text-sm">
              Authorized local PDF
              <select
                aria-label="Authorized local PDF"
                className={field}
                value={docId}
                onChange={(e) => {
                  clearSelection()
                  setChunks([])
                  setDocId(Number(e.target.value))
                  setPage('1')
                }}
              >
                <option value={0}>Choose from Library</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              PDF page
              <input
                className={field}
                type="number"
                min={1}
                max={selectedDoc?.page_count ?? 1}
                value={page}
                onChange={(e) => {
                  clearSelection()
                  setChunks([])
                  setPage(e.target.value)
                }}
              />
            </label>
            <Button
              type="button"
              disabled={!canRead}
              onClick={() => {
                clearSelection()
                void run(async () => setChunks(await listChunks(docId, pageNumber)))
              }}
            >
              Choose paragraph
            </Button>
            {chunks.map((chunk) => (
              <div className="rounded border border-line p-2 text-sm" key={chunk.id}>
                <p className="whitespace-pre-wrap break-words">{chunk.text}</p>
                <Button
                  type="button"
                  onClick={() => {
                    clearSelection()
                    void run(async () => {
                      const p = await api<CheckedPassage>('POST', `${path}/preview`, {
                        document_id: docId,
                        chunk_id: chunk.id
                      })
                      if (
                        !validPassage(p, docId, chunk.id) ||
                        p.page !== pageNumber ||
                        p.quote !== chunk.text
                      )
                        throw new Error('Preview mismatch')
                      setPreview(p)
                    })
                  }}
                >
                  Preview paragraph {chunk.ordinal + 1}
                </Button>
              </div>
            ))}
          </div>
          {(preview || review) && (
            <div className="min-w-0 space-y-3 rounded-lg border border-line p-3 [overflow-wrap:anywhere]">
              <h4 className="font-semibold">
                {review ? 'Current local source review' : 'Exact source preview'}
              </h4>
              <p className="text-sm">
                {review?.document_title ?? selectedDoc?.title} · page{' '}
                {(review?.passage ?? preview)?.page}
              </p>
              <blockquote className="whitespace-pre-wrap break-words text-sm">
                {(review?.passage ?? preview)?.quote}
              </blockquote>
              <label className="block text-sm">
                Category
                <select
                  className={field}
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value as Category)
                    setConfirmation(false)
                  }}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Private owner note
                <textarea
                  aria-label="Private owner note"
                  className={field}
                  rows={3}
                  maxLength={1000}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value)
                    setConfirmation(false)
                  }}
                />
              </label>
              <label className="block text-sm">
                Tags (comma-separated, optional)
                <input
                  aria-label="Tags"
                  className={field}
                  maxLength={200}
                  value={tagsText}
                  onChange={(e) => {
                    setTagsText(e.target.value)
                    setConfirmation(false)
                  }}
                />
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmation}
                  onChange={(e) => setConfirmation(e.target.checked)}
                />
                I have reviewed this exact authorized passage and want to save these labels.
              </label>
              <Button
                type="button"
                disabled={!confirmation || !note.trim()}
                onClick={() =>
                  void run(async () => {
                    const expected = review?.passage ?? preview!
                    const body = {
                      source_digest: expected.source_digest,
                      category,
                      owner_note: note.trim(),
                      tags: tagsText
                        .split(',')
                        .map((t) => t.trim().toLowerCase())
                        .filter(Boolean),
                      confirmed: true
                    }
                    const result = review
                      ? await api<Reviewed>('PUT', `${path}/${review.id}`, {
                          ...body,
                          version: review.version
                        })
                      : await api<Reviewed>('POST', path, {
                          ...body,
                          document_id: expected.document_id,
                          chunk_id: expected.chunk_id
                        })
                    if (
                      !samePassage(result.passage, expected) ||
                      result.category !== category ||
                      result.owner_note !== note.trim() ||
                      !validTags(result.tags) ||
                      result.attestation !== 'unattested' ||
                      result.status !== 'verified-local-edition' ||
                      !/^[a-f0-9]{32}$/.test(result.id) ||
                      !Number.isSafeInteger(result.version) ||
                      result.version < 1 ||
                      result.document_title !== (review?.document_title ?? selectedDoc?.title) ||
                      (review && (result.id !== review.id || result.version !== review.version + 1))
                    )
                      throw new Error('Save mismatch')
                    clearSelection()
                    await reload()
                    setStatus('Saved owner labels. Source must be checked again before use.')
                  })
                }
              >
                {review ? 'Confirm label update' : 'Confirm save entry'}
              </Button>
              {review && (
                <div className="space-y-2 rounded-lg border border-line p-3">
                  {review.attestation === 'owner-attested' ? (
                    <>
                      <p className="text-sm">
                        Owner-attested: you personally checked this fact or attribution against the
                        exact source above.
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() =>
                          void run(async () => {
                            const r = await api<Reviewed>('POST', `${path}/${review.id}/attest`, {
                              version: review.version,
                              source_digest: review.passage.source_digest,
                              attested: false
                            })
                            if (r.attestation !== 'unattested' || r.version !== review.version + 1)
                              throw new Error('Withdraw mismatch')
                            clearSelection()
                            await reload()
                            setStatus('Attestation withdrawn. Entry is not owner-attested.')
                          })
                        }
                      >
                        Withdraw attestation
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-muted">
                        Not owner-attested. Saving labels does not verify a fact or attribution.
                      </p>
                      <label className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={attestCheck}
                          onChange={(e) => setAttestCheck(e.target.checked)}
                        />
                        I personally checked this fact or attribution against the exact source above
                        and attest it is accurate.
                      </label>
                      <Button
                        type="button"
                        disabled={!attestCheck}
                        onClick={() =>
                          void run(async () => {
                            const r = await api<Reviewed>('POST', `${path}/${review.id}/attest`, {
                              version: review.version,
                              source_digest: review.passage.source_digest,
                              attested: true
                            })
                            if (
                              r.attestation !== 'owner-attested' ||
                              typeof r.attested_at !== 'string' ||
                              r.version !== review.version + 1 ||
                              !samePassage(r.passage, review.passage)
                            )
                              throw new Error('Attest mismatch')
                            clearSelection()
                            await reload()
                            setStatus('Owner-attested against the exact source.')
                          })
                        }
                      >
                        Attest as owner
                      </Button>
                    </>
                  )}
                </div>
              )}
              {review && onInsert && (
                <>
                  <p className="text-sm text-muted">
                    Append the exact passage and local source to your unsaved draft. This will not
                    save, submit or grade it.
                  </p>
                  <Button
                    type="button"
                    disabled={insertion.length > remaining}
                    onClick={() =>
                      void run(async () => {
                        const r = await api<Reviewed>('POST', `${path}/${review.id}/use`, {
                          version: review.version,
                          source_digest: review.passage.source_digest,
                          confirmed: true
                        })
                        if (
                          r.id !== review.id ||
                          r.version !== review.version ||
                          r.status !== 'verified-local-edition' ||
                          r.document_title !== review.document_title ||
                          !samePassage(r.passage, review.passage)
                        )
                          throw new Error('Use mismatch')
                        if (!alive.current) return
                        if (
                          draftCapacity.current.disabled ||
                          insertion.length > draftCapacity.current.remaining
                        ) {
                          setStatus(
                            'Draft changed while checking the source. Nothing was inserted; review the entry again.'
                          )
                          clearSelection()
                          return
                        }
                        onInsert(insertion)
                        clearSelection()
                        setStatus('Appended to unsaved answer. Save draft when ready.')
                      })
                    }
                  >
                    Recheck and append to draft
                  </Button>
                </>
              )}
              <Button type="button" variant="ghost" onClick={clearSelection}>
                Cancel source review
              </Button>
            </div>
          )}
        </fieldset>
      )}
      {busy && (
        <p role="status" className="text-sm">
          Checking local source…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
    </section>
  )
}
