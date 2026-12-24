import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'

type RangePyqs = components['schemas']['RangeOut']
const DEFAULT_LENGTH = 10

function summary(result: RangePyqs): string {
  if (result.status === 'not-enough-data')
    return 'Not enough data: no syllabus topic is mapped to these pages.'
  const topics = result.topics.map((t) => `${t.title} (${t.questions})`).join(', ')
  if (result.questions === 0) return `No tagged PYQ yet on the topics here: ${topics}.`
  return `${result.questions} ${result.questions === 1 ? 'PYQ links' : 'PYQs link'} here: ${topics}.`
}

/** Shown before a session is started: how often the pages the owner is about to read were asked. */
export function RangePyqs({
  documentId,
  page,
  total
}: {
  documentId: number
  page: number
  total: number
}): React.JSX.Element {
  const [chosen, setChosen] = useState<{ from: number; text: string } | null>(null)
  const text =
    chosen?.from === page ? chosen.text : String(Math.min(total, page + DEFAULT_LENGTH - 1))
  const end = Number(text)
  const valid = Number.isInteger(end) && end >= page && end <= total
  const key = `${documentId}:${page}:${end}`
  const [result, setResult] = useState<{ key: string; text: string; stale: number } | null>(null)

  useEffect(() => {
    if (!valid) return
    let alive = true
    const timer = setTimeout(() => {
      api<RangePyqs>(
        'GET',
        `/reader-marks/documents/${documentId}/pyqs?start_page=${page}&end_page=${end}`
      )
        .then((r) => alive && setResult({ key, text: summary(r), stale: r.unverified_mappings }))
        .catch(
          () => alive && setResult({ key, text: 'Linked PYQs could not be checked.', stale: 0 })
        )
    }, 400)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [documentId, page, end, valid, key])

  const shown = result?.key === key ? result : null
  return (
    <section
      aria-label="PYQs in this range"
      className="flex shrink-0 flex-wrap items-center gap-2 text-sm"
    >
      <label className="flex items-center gap-2 text-muted">
        Before you start: pages {page} to
        <input
          type="number"
          aria-label="Last page of the range"
          min={page}
          max={total}
          value={text}
          onChange={(e) => setChosen({ from: page, text: e.target.value })}
          className="min-h-10 w-20 rounded-lg border border-line bg-app-bg px-2 text-center text-fg"
        />
      </label>
      <p role="status" className="min-w-0 flex-1 break-words">
        {!valid
          ? `Choose a page from ${page} to ${total}.`
          : (shown?.text ?? 'Checking linked PYQs…')}
        {valid && !!shown?.stale && ` ${shown.stale} mapping(s) need a fresh check.`}
      </p>
    </section>
  )
}
