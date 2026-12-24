import { useEffect, useRef, useState } from 'react'
import {
  ApiError,
  findPracticeSources,
  type CheckedPyqPassage,
  type PracticeSources
} from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'

function samePassage(a: CheckedPyqPassage, b: CheckedPyqPassage): boolean {
  return (
    a.chunk_id === b.chunk_id &&
    a.document_id === b.document_id &&
    a.page === b.page &&
    a.char_start === b.char_start &&
    a.char_end === b.char_end &&
    a.text === b.text &&
    a.book_sha256 === b.book_sha256
  )
}

export function PracticeSourcePanel({
  attemptId,
  questionId
}: {
  attemptId: string
  questionId: string
}): React.JSX.Element {
  const [data, setData] = useState<PracticeSources | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { requestReader } = useGate()
  const generation = useRef(0)

  useEffect(() => {
    return () => {
      generation.current += 1
    }
  }, [attemptId, questionId])

  async function load(open?: CheckedPyqPassage): Promise<void> {
    const request = ++generation.current
    setBusy(true)
    setData(null)
    setError(null)
    try {
      const fresh = await findPracticeSources(attemptId)
      if (request !== generation.current) return
      if (fresh.attempt_id !== attemptId || fresh.question_id !== questionId) {
        throw new Error('The source response does not match this practice receipt.')
      }
      if (open && ![...fresh.saved, ...fresh.suggestions].some((p) => samePassage(p, open))) {
        throw new Error(
          'The selected source candidate changed. Find local reading candidates again.'
        )
      }
      setData(fresh)
      if (open) requestReader({ documentId: open.document_id, page: open.page })
    } catch (reason) {
      if (request !== generation.current) return
      const detail =
        reason instanceof ApiError ? (reason.body as { detail?: unknown } | null)?.detail : null
      setError(
        typeof detail === 'string'
          ? detail
          : reason instanceof Error
            ? reason.message
            : 'Could not load reading candidates.'
      )
    } finally {
      if (request === generation.current) setBusy(false)
    }
  }

  const passages = data
    ? [
        ...data.saved.map((passage) => ({ passage, saved: true })),
        ...data.suggestions.map((passage) => ({ passage, saved: false }))
      ]
    : []
  return (
    <section
      aria-label="Practice source mapping"
      aria-busy={busy}
      className="flex flex-col gap-2 rounded-lg border border-line p-3"
    >
      <h3 className="font-semibold">Continue to local source mapping</h3>
      <p className="text-sm text-muted">
        Review reading candidates for this completed local receipt. A lexical match is not proof of
        relevance or the correct answer. This is not a completed second pass and changes no records.
        After reading, return to this question for a fresh practice attempt and review its wording
        cues.
      </p>
      <div>
        <Button disabled={busy} onClick={() => void load()}>
          Find local reading candidates
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {data && passages.length === 0 && (
        <p role="status" className="text-sm text-muted">
          No matching local passages.
        </p>
      )}
      {passages.length > 0 && (
        <ul aria-label="Receipt-bound reading candidates" className="flex flex-col gap-2">
          {passages.map(({ passage: p, saved }) => (
            <li key={p.chunk_id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
              <p className="font-semibold">
                {p.title} · Page {p.page}
              </p>
              <p className="text-sm text-muted">
                {saved ? 'Previously saved candidate' : 'Lexical candidate'} · PDF edition checked
                at lookup
              </p>
              <p className="whitespace-pre-wrap">{p.text}</p>
              <p className="text-xs text-muted">Matched words: {p.matched_terms.join(', ')}</p>
              <p className="text-xs text-muted">
                Imported file fingerprint:{' '}
                <code title={p.book_sha256}>{p.book_sha256.slice(0, 12)}…</code>
              </p>
              <div>
                <Button disabled={busy} onClick={() => void load(p)}>
                  Recheck and open page {p.page}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
