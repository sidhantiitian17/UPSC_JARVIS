import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import { READER_MARKS_MESSAGES, type ReaderMarksMessageKey } from '../i18n/screens/reader-marks'
import { screenText } from '../i18n/screens/types'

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

type Copy = (key: ReaderMarksMessageKey, vars?: Record<string, string | number>) => string

function summary(result: Result, copy: Copy): string {
  if (result.status === 'not-enough-data') return copy('insufficient')
  const topics = result.topics.map((t) => t.title + ' (' + t.questions + ')').join(', ')
  if (result.questions === 0 && !result.truncated) return copy('zero', { topics })
  const key = result.truncated
    ? result.questions === 1
      ? 'truncatedSingle'
      : 'truncatedPlural'
    : result.questions === 1
      ? 'single'
      : 'plural'
  return copy(key, { count: result.questions, topics })
}

function resultText(result: Result, copy: Copy): string {
  return [
    summary(result, copy),
    result.unverified_mappings ? copy('unverified', { count: result.unverified_mappings }) : '',
    result.ambiguous_mappings ? copy('ambiguous', { count: result.ambiguous_mappings }) : '',
    result.truncated ? copy('cap') : ''
  ]
    .filter(Boolean)
    .join(' ')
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
  const { locale } = useLocale()
  const copy: Copy = (key, vars) => screenText(READER_MARKS_MESSAGES, locale, key, vars)
  const max = Math.min(total, page + MAX_PAGES - 1)
  const [text, setText] = useState(() => String(Math.min(total, page + 9)))
  const end = Number(text)
  const valid = Number.isInteger(end) && end >= page && end <= max
  const [message, setMessage] = useState<Result | 'failed' | null>(null)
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
    setMessage(null)
    try {
      const result = await api<Result>('POST', `/reader-marks/documents/${documentId}/pyqs`, {
        start_page: page,
        end_page: end,
        book_sha256: bookSha256,
        confirmed: true
      })
      if (request !== generation.current) return
      if (result.start_page !== page || result.end_page !== end) throw new Error('Stale range')
      // Preserve the existing failure path for malformed responses. Formatting is pure
      // and the locale-independent result is retained only after it can be displayed.
      resultText(result, copy)
      setMessage(result)
    } catch {
      if (request === generation.current) setMessage('failed')
    } finally {
      if (request === generation.current) setPending(false)
    }
  }

  return (
    <section
      aria-label={copy('range')}
      className="flex shrink-0 flex-wrap items-center gap-2 text-sm"
    >
      <label className="flex items-center gap-2 text-muted">
        {copy('editionPages', { page })}
        <input
          type="number"
          aria-label={copy('lastPage')}
          min={page}
          max={max}
          value={text}
          onChange={(e) => {
            generation.current += 1
            setText(e.target.value)
            setMessage(null)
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
        {copy('checkPyqs')}
      </button>
      <p role="status" className="min-w-0 flex-1 break-words">
        {!valid
          ? copy('chooseRange', { page, max })
          : pending
            ? copy('checking')
            : message === 'failed'
              ? copy('rangeError')
              : message
                ? resultText(message, copy)
                : copy('rangeHint')}
      </p>
    </section>
  )
}
