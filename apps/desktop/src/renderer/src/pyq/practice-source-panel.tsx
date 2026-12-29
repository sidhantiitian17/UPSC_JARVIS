import { useEffect, useRef, useState } from 'react'
import {
  ApiError,
  findPracticeSources,
  type CheckedPyqPassage,
  type PracticeSources
} from '../api/client'
import { Button } from '../components/ui/button'
import { usePyqSourceText } from '../i18n/screens/pyq-sources'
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

type PracticeSourceMessage = { key: 'wrongReceipt' | 'changed' | 'loadError' } | { detail: string }

export function PracticeSourcePanel({
  attemptId,
  questionId
}: {
  attemptId: string
  questionId: string
}): React.JSX.Element {
  const text = usePyqSourceText()
  const [data, setData] = useState<PracticeSources | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PracticeSourceMessage | null>(null)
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
        setError({ key: 'wrongReceipt' })
        return
      }
      if (open && ![...fresh.saved, ...fresh.suggestions].some((p) => samePassage(p, open))) {
        setError({ key: 'changed' })
        return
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
            ? { detail }
            : null
          : reason instanceof Error
            ? reason.message
              ? { detail: reason.message }
              : null
            : { key: 'loadError' }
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
      aria-label={text('practice')}
      aria-busy={busy}
      className="flex flex-col gap-2 rounded-lg border border-line p-3"
    >
      <h3 className="font-semibold">{text('practiceHeading')}</h3>
      <p className="text-sm text-muted">{text('practiceIntro')}</p>
      <div>
        <Button disabled={busy} onClick={() => void load()}>
          {text('findCandidates')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </p>
      )}
      {data && passages.length === 0 && (
        <p role="status" className="text-sm text-muted">
          {text('noCandidates')}
        </p>
      )}
      {passages.length > 0 && (
        <ul aria-label={text('candidates')} className="flex flex-col gap-2">
          {passages.map(({ passage: p, saved }) => (
            <li key={p.chunk_id} className="flex flex-col gap-2 rounded-lg border border-line p-3">
              <p className="font-semibold">{text('titlePage', { title: p.title, page: p.page })}</p>
              <p className="text-sm text-muted">
                {text(saved ? 'previous' : 'lexical')} · {text('editionChecked')}
              </p>
              <p className="whitespace-pre-wrap">{p.text}</p>
              <p className="text-xs text-muted">
                {text('terms', { terms: p.matched_terms.join(', ') })}
              </p>
              <p className="text-xs text-muted">
                {text('fingerprint')}{' '}
                <code title={p.book_sha256}>{p.book_sha256.slice(0, 12)}…</code>
              </p>
              <div>
                <Button disabled={busy} onClick={() => void load(p)}>
                  {text('recheck', { page: p.page })}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
