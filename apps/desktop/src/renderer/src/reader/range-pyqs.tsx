import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'

type Result = {
  status: 'not-enough-data' | 'linked'
  start_page: number
  end_page: number
  questions: number
  topics: { title: string; questions: number }[]
  unverified_mappings: number
  ambiguous_mappings: number
  truncated: boolean
}
const MAX_PAGES = 12

function summary(result: Result): string {
  if (result.status === 'not-enough-data')
    return 'Not enough data: no checked topic could be linked to these pages.'
  const topics = result.topics.map((t) => `${t.title} (${t.questions})`).join(', ')
  if (result.questions === 0 && !result.truncated)
    return `No verified PYQ links on the topics here: ${topics}.`
  return `${result.truncated ? 'At least ' : ''}${result.questions} ${result.questions === 1 ? 'PYQ links' : 'PYQs link'} here: ${topics}.`
}

/** The parent keys this panel by loaded edition, page and privacy/gate revision. */
export function RangePyqs({
  documentId,
  page,
  total,
  bookSha256
}: {
  documentId: number
  page: number
  total: number
  bookSha256: string
}): React.JSX.Element {
  const max = Math.min(total, page + MAX_PAGES - 1)
  const [text, setText] = useState(() => String(Math.min(total, page + 9)))
  const end = Number(text)
  const valid = Number.isInteger(end) && end >= page && end <= max
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const generation = useRef(0)
  useEffect(
    () => () => {
      generation.current += 1
    },
    []
  )

  async function check(): Promise<void> {
    if (!valid || pending) return
    const request = ++generation.current
    setPending(true)
    setMessage('')
    try {
      const result = await api<Result>('POST', `/reader-marks/documents/${documentId}/pyqs`, {
        start_page: page,
        end_page: end,
        book_sha256: bookSha256,
        confirmed: true
      })
      if (request !== generation.current) return
      if (result.start_page !== page || result.end_page !== end) throw new Error('Stale range')
      setMessage(
        [
          summary(result),
          result.unverified_mappings
            ? `${result.unverified_mappings} mapping(s) need a fresh check.`
            : '',
          result.ambiguous_mappings
            ? `${result.ambiguous_mappings} ambiguous mapping(s) omitted.`
            : '',
          result.truncated ? 'Result limited by the local evidence cap.' : ''
        ]
          .filter(Boolean)
          .join(' ')
      )
    } catch {
      if (request === generation.current)
        setMessage('Linked PYQs could not be checked. Check the local edition and indexed pages.')
    } finally {
      if (request === generation.current) setPending(false)
    }
  }

  return (
    <section
      aria-label="PYQs in this range"
      className="flex shrink-0 flex-wrap items-center gap-2 text-sm"
    >
      <label className="flex items-center gap-2 text-muted">
        Edition pages {page} to
        <input
          type="number"
          aria-label="Last page of the range"
          min={page}
          max={max}
          value={text}
          onChange={(e) => {
            generation.current += 1
            setText(e.target.value)
            setMessage('')
            setPending(false)
          }}
          className="min-h-10 w-20 rounded-lg border border-line bg-app-bg px-2 text-center text-fg"
        />
      </label>
      <button
        type="button"
        disabled={!valid || pending}
        onClick={() => void check()}
        className="rounded border border-line px-2 py-1 disabled:opacity-50"
      >
        Check linked PYQs
      </button>
      <p role="status" className="min-w-0 flex-1 break-words">
        {!valid
          ? `Choose a page from ${page} to ${max}.`
          : pending
            ? 'Checking linked PYQs…'
            : message || 'Checks local Prelims GS I links only, not a relevance score.'}
      </p>
    </section>
  )
}
