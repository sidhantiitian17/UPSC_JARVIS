import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import { Button } from '../components/ui/button'

type Proposal = {
  preview_id: string
  stem: string
  options: string[]
  answer_index: number
  source_quote: string
  chunk_id: number
  page: number
  ordinal: number
  already_enrolled: boolean
}
type Batch = {
  session_id: number
  document_id: number
  range_digest: string
  first_page: number
  last_page: number
  cards: Proposal[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const nonnegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const hash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 8192

function validBatch(value: unknown, session: number): value is Batch {
  if (
    !isObject(value) ||
    value.session_id !== session ||
    !positive(value.document_id) ||
    !hash(value.range_digest) ||
    !positive(value.first_page) ||
    !positive(value.last_page) ||
    value.last_page < value.first_page ||
    !Array.isArray(value.cards) ||
    value.cards.length < 1 ||
    value.cards.length > 10
  )
    return false
  const first = value.first_page
  const last = value.last_page
  const seen = new Set<string>()
  return value.cards.every((card) => {
    if (
      !isObject(card) ||
      !hash(card.preview_id) ||
      seen.has(card.preview_id) ||
      !text(card.stem) ||
      !text(card.source_quote) ||
      !Array.isArray(card.options) ||
      card.options.length !== 4 ||
      !card.options.every(text) ||
      new Set(card.options).size !== 4 ||
      !nonnegative(card.answer_index) ||
      card.answer_index > 3 ||
      !positive(card.chunk_id) ||
      !positive(card.page) ||
      card.page < first ||
      card.page > last ||
      !nonnegative(card.ordinal) ||
      typeof card.already_enrolled !== 'boolean'
    )
      return false
    seen.add(card.preview_id)
    return true
  })
}

function matchesPreview(candidate: Batch, reviewed: Batch): boolean {
  if (
    candidate.document_id !== reviewed.document_id ||
    candidate.range_digest !== reviewed.range_digest ||
    candidate.first_page !== reviewed.first_page ||
    candidate.last_page !== reviewed.last_page
  )
    return false
  return candidate.cards.every((card) => {
    const original = reviewed.cards.find((item) => item.preview_id === card.preview_id)
    return (
      original !== undefined &&
      card.stem === original.stem &&
      card.source_quote === original.source_quote &&
      card.chunk_id === original.chunk_id &&
      card.page === original.page &&
      card.ordinal === original.ordinal &&
      card.answer_index === original.answer_index &&
      card.already_enrolled === original.already_enrolled &&
      card.options.every((option, index) => option === original.options[index])
    )
  })
}

function message(error: unknown, fallback: string): string {
  if (error instanceof ApiError && isObject(error.body) && typeof error.body.detail === 'string') {
    return error.body.detail
  }
  return fallback
}

export function SessionFlashcardsPanel({ sessionId }: { sessionId: number }): React.JSX.Element {
  const [batch, setBatch] = useState<Batch | null>(null)
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const [saved, setSaved] = useState<Record<string, number>>({})
  const [selection, setSelection] = useState<'local_ai' | 'deterministic' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const locked = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      sequence.current += 1
    }
  }, [])

  const path = `/sessions/${sessionId}/flashcards`
  function clear(): void {
    setBatch(null)
    setConfirmed(new Set())
    setSaved({})
    setSelection(null)
  }
  async function preview(): Promise<void> {
    if (locked.current) return
    locked.current = true
    const ticket = ++sequence.current
    clear()
    setError('')
    setBusy(true)
    try {
      const result = await api<unknown>('GET', path)
      if (!alive.current || ticket !== sequence.current) return
      if (!validBatch(result, sessionId)) {
        setError('Invalid session flashcard preview. No cards can be saved.')
        return
      }
      setBatch(result)
    } catch (error) {
      if (alive.current && ticket === sequence.current)
        setError(message(error, 'Source flashcards are unavailable.'))
    } finally {
      if (alive.current && ticket === sequence.current) {
        locked.current = false
        setBusy(false)
      }
    }
  }

  async function suggest(): Promise<void> {
    if (locked.current || !batch || selection === 'local_ai') return
    const reviewed = batch
    locked.current = true
    const ticket = ++sequence.current
    clear()
    setError('')
    setBusy(true)
    try {
      const result = await api<unknown>('POST', path + '/suggest', {
        range_digest: reviewed.range_digest,
        preview_ids: reviewed.cards.map((card) => card.preview_id),
        confirmed: true
      })
      if (!alive.current || ticket !== sequence.current) return
      const method = isObject(result) ? result.selection : undefined
      if (
        (method !== 'local_ai' && method !== 'deterministic') ||
        !validBatch(result, sessionId) ||
        !matchesPreview(result, reviewed)
      ) {
        setError('Invalid session flashcard suggestion. Preview the source again before saving.')
        return
      }
      setSelection(method)
      setBatch(result)
    } catch (error) {
      if (alive.current && ticket === sequence.current)
        setError(message(error, 'The reading range could not be rechecked. Preview it again.'))
    } finally {
      if (alive.current && ticket === sequence.current) {
        locked.current = false
        setBusy(false)
      }
    }
  }

  async function save(card: Proposal): Promise<void> {
    if (locked.current || !batch || !confirmed.has(card.preview_id) || saved[card.preview_id])
      return
    locked.current = true
    const ticket = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const result = await api<unknown>('POST', path + '/save', {
        range_digest: batch.range_digest,
        preview_id: card.preview_id,
        confirmed: true
      })
      if (!alive.current || ticket !== sequence.current) return
      if (!isObject(result) || !positive(result.card_id) || !positive(result.question_id)) {
        clear()
        setError('Card outcome could not be confirmed. Preview again before retrying.')
        return
      }
      const cardId = result.card_id
      setSaved((prior) => ({ ...prior, [card.preview_id]: cardId }))
      setConfirmed((prior) => {
        const next = new Set(prior)
        next.delete(card.preview_id)
        return next
      })
    } catch (error) {
      if (alive.current && ticket === sequence.current) {
        clear()
        setError(
          message(error, 'Card could not be confirmed. Preview the source again before retrying.')
        )
      }
    } finally {
      if (alive.current && ticket === sequence.current) {
        locked.current = false
        setBusy(false)
      }
    }
  }

  return (
    <section
      aria-label="Optional session flashcards"
      className="flex flex-col gap-2 self-stretch rounded-lg border border-line p-3"
    >
      <h3 className="font-semibold">Optional source flashcards</h3>
      <p className="text-sm text-muted">
        New checked reading ranges can suggest one to ten source-text clozes. Reviewing or saving a
        card does not add XP or change this gate result. Nothing is enrolled automatically.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void preview()}>
          {batch ? 'Refresh session flashcards' : 'Preview session flashcards'}
        </Button>
        {batch && (
          <Button variant="ghost" disabled={busy} onClick={clear}>
            Hide session flashcards
          </Button>
        )}
      </div>
      {busy && (
        <p role="status" className="text-sm text-muted">
          Checking exact local evidence…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {batch && (
        <>
          {selection === 'local_ai' ? (
            <p role="status" className="text-sm text-muted">
              Selected by local AI from these exact source clozes. The model did not write them.
            </p>
          ) : (
            <>
              {selection === 'deterministic' && (
                <p role="status" className="text-sm text-muted">
                  No local AI selection. Showing the original source clozes.
                </p>
              )}
              <p className="text-xs text-muted">
                Optional: only the checked source clozes and excerpts are sent to the configured
                local model. This app does not call a cloud provider for this action.
              </p>
              <Button variant="ghost" disabled={busy} onClick={() => void suggest()}>
                Use local AI to select flashcards
              </Button>
            </>
          )}
          <p className="text-sm">
            Recorded checked reading pages {batch.first_page}–{batch.last_page}.
          </p>
          <ul aria-label="Source-proven flashcard proposals" className="flex flex-col gap-2">
            {batch.cards.map((card, index) => {
              const number = index + 1
              const isSaved = saved[card.preview_id] !== undefined
              return (
                <li
                  key={card.preview_id}
                  className="flex flex-col gap-2 rounded border border-line p-3"
                >
                  <p className="text-xs text-muted">
                    Page {card.page} · paragraph {card.ordinal + 1}
                  </p>
                  <p className="font-medium break-words">{card.stem}</p>
                  <p className="text-sm break-words">Choices: {card.options.join(' · ')}</p>
                  <p className="text-sm font-medium break-words">
                    Recorded answer: {card.options[card.answer_index]}
                  </p>
                  <blockquote className="text-sm text-muted break-words">
                    {card.source_quote}
                  </blockquote>
                  {card.already_enrolled && (
                    <p className="text-xs text-muted">
                      Already in Review; saving reuses the existing card.
                    </p>
                  )}
                  {isSaved ? (
                    <p role="status" className="text-sm">
                      In Review · card {saved[card.preview_id]}
                    </p>
                  ) : (
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        aria-label={`Confirm flashcard ${number}`}
                        checked={confirmed.has(card.preview_id)}
                        disabled={busy}
                        onChange={(event) => {
                          const checked = event.target.checked
                          setConfirmed((prior) => {
                            const next = new Set(prior)
                            if (checked) next.add(card.preview_id)
                            else next.delete(card.preview_id)
                            return next
                          })
                        }}
                      />
                      I reviewed this exact source cloze and want it in Review.
                    </label>
                  )}
                  <Button
                    disabled={busy || isSaved || !confirmed.has(card.preview_id)}
                    onClick={() => void save(card)}
                  >
                    Save flashcard {number}
                  </Button>
                </li>
              )
            })}
          </ul>
          <p className="text-xs text-muted">
            These are mechanical source-text clozes, not independent factual validation, mastery or
            a new scored test. The source is rechecked when each card is saved.
          </p>
        </>
      )}
    </section>
  )
}
