import { useLayoutEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useGate } from '../gate/gate-host'
import { recheckPassage, type CheckedPassage } from '../reader/checked-source'

type Result = {
  question_id: number
  revision: number
  status: 'verified' | 'pending' | 'unbound'
  review_digest: string | null
  static_source: CheckedPassage | null
  ca_source: CheckedPassage | null
}
const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const positive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0
function valid(p: CheckedPassage | null): p is CheckedPassage {
  return (
    !!p &&
    positive(p.document_id) &&
    positive(p.chunk_id) &&
    positive(p.page) &&
    Number.isSafeInteger(p.ordinal) &&
    p.ordinal >= 0 &&
    Number.isSafeInteger(p.char_start) &&
    p.char_start >= 0 &&
    Number.isSafeInteger(p.char_end) &&
    p.char_end > p.char_start &&
    hex(p.source_digest) &&
    hex(p.book_sha256) &&
    typeof p.quote === 'string' &&
    !!p.quote.trim() &&
    Array.from(p.quote).length <= 900 &&
    Array.from(p.quote).length === p.char_end - p.char_start
  )
}
function same(a: CheckedPassage | null, b: CheckedPassage): boolean {
  return (
    !!a &&
    (
      [
        'document_id',
        'chunk_id',
        'page',
        'ordinal',
        'char_start',
        'char_end',
        'source_digest',
        'book_sha256',
        'quote'
      ] as const
    ).every((key) => a[key] === b[key])
  )
}
export function CaSavedSources({
  questionId,
  revision,
  disabled
}: {
  questionId: number
  revision: number
  disabled: boolean
}): React.JSX.Element {
  const { privacyRevision, privacyPending, privacyUncertain } = useGate()
  const blocked = disabled || privacyPending || privacyUncertain
  return (
    <CaSavedSourcesInner
      key={`${questionId}:${revision}:${privacyRevision}:${blocked}`}
      questionId={questionId}
      revision={revision}
      blocked={blocked}
    />
  )
}

function CaSavedSourcesInner({
  questionId,
  revision,
  blocked
}: {
  questionId: number
  revision: number
  blocked: boolean
}): React.JSX.Element {
  const { requestReader } = useGate()
  const [result, setResult] = useState<Result | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const active = useRef(false)
  // Identity/privacy changes unmount this child; synchronous layout cleanup
  // prevents late async replies from opening the old source after a lock.
  useLayoutEffect(
    () => () => {
      seq.current += 1
    },
    []
  )
  function clear(): void {
    seq.current += 1
    setResult(null)
    setMessage('')
    setBusy(false)
  }
  async function run(role?: 'static' | 'ca'): Promise<void> {
    if (active.current || blocked || (role && !result)) return
    const expected = result
    setResult(null)
    setMessage('')
    active.current = true
    setBusy(true)
    const id = ++seq.current
    try {
      const fresh = await api<Result>(
        'POST',
        '/current-affairs/mains-prompt/' + questionId + '/sources',
        { revision }
      )
      if (id !== seq.current) return
      if (!fresh || fresh.question_id !== questionId || fresh.revision !== revision)
        throw Error('Receipt mismatch')
      if (fresh.status === 'unbound' || fresh.status === 'pending') {
        if (
          fresh.static_source !== null ||
          fresh.ca_source !== null ||
          fresh.review_digest !== null
        )
          throw Error('Unexpected source')
        setMessage(
          fresh.status === 'unbound'
            ? 'No current local CA source binding. This may be manual, edited, cleared or restored history.'
            : 'Saved source evidence changed or is unavailable. No source text shown.'
        )
        return
      }
      if (
        fresh.status !== 'verified' ||
        !hex(fresh.review_digest) ||
        !valid(fresh.static_source) ||
        !valid(fresh.ca_source) ||
        fresh.static_source.document_id === fresh.ca_source.document_id ||
        fresh.static_source.book_sha256 === fresh.ca_source.book_sha256
      )
        throw Error('Invalid evidence')
      if (role) {
        const passage = role === 'static' ? fresh.static_source : fresh.ca_source
        if (
          !expected ||
          fresh.review_digest !== expected.review_digest ||
          !same(expected.static_source, fresh.static_source) ||
          !same(expected.ca_source, fresh.ca_source)
        )
          throw Error('Source changed')
        const citation: CheckedPassage = {
          ...passage,
          ca_mains_reference: {
            question_id: questionId,
            revision,
            review_digest: fresh.review_digest,
            role
          }
        }
        await recheckPassage(citation)
        if (id === seq.current)
          requestReader({ documentId: citation.document_id, page: citation.page, citation })
      } else setResult(fresh)
    } catch {
      if (id === seq.current)
        setMessage('Could not recheck the exact saved sources. No source text shown.')
    } finally {
      active.current = false
      if (id === seq.current) setBusy(false)
    }
  }
  return (
    <div className="mt-2 space-y-2">
      <Button
        type="button"
        variant="secondary"
        disabled={busy || blocked}
        onClick={() => void run()}
      >
        Recheck saved practice sources
      </Button>
      {!blocked && message && (
        <p role="status" className="text-xs text-muted">
          {message}
        </p>
      )}
      {!blocked && result && result.static_source && result.ca_source && (
        <div className="space-y-2 rounded border border-line p-2">
          <p className="text-xs text-muted">
            Exact local passages rechecked now, not verified claims about the headline.
          </p>
          {(
            [
              ['static', result.static_source],
              ['ca', result.ca_source]
            ] as const
          ).map(([role, p]) => (
            <div key={role} className="space-y-1">
              <p className="text-xs font-medium">
                {role === 'static' ? 'Static microtheme' : 'Current-affairs'} · PDF {p.document_id}{' '}
                · Page {p.page} · Passage {p.chunk_id}
              </p>
              <blockquote className="text-sm whitespace-pre-wrap break-words">{p.quote}</blockquote>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(role)}>
                {role === 'static'
                  ? 'Open verified static page'
                  : 'Open verified current-affairs page'}
              </Button>
            </div>
          ))}
          <Button type="button" variant="ghost" onClick={clear}>
            Close saved source evidence
          </Button>
        </div>
      )}
    </div>
  )
}
