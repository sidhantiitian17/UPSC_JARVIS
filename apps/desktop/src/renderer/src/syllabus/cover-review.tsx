import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import { setReviewed } from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useCoverText } from '../i18n/screens/syllabus-cover'
import { linesToReview, papersInOrder, type Cover, type ReviewLine } from './cover-model'

export function CoverReview({
  cover,
  onClose
}: {
  cover: Cover
  onClose: () => void
}): React.JSX.Element {
  const tx = useCoverText()
  const [roster, setRoster] = useState(cover.roster_sha256 ?? '')
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [paper, setPaper] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const top = useRef<HTMLHeadingElement>(null)

  useEffect(() => top.current?.focus(), [])

  const papers = papersInOrder(cover.nodes)
  const lines = useMemo(() => linesToReview(cover.nodes, marked), [cover.nodes, marked])
  const here = lines.filter((l) => !paper || l.paper.id === paper)
  const current = here.find((l) => !skipped.has(l.line.id))

  async function mark(line: ReviewLine): Promise<void> {
    if (busy) return
    setBusy(true)
    setError(null)
    setMessage(null)
    const ids = line.items.map((i) => i.node.id)
    try {
      const status = await setReviewed(ids, true, roster)
      setRoster(status.roster_sha256 ?? '')
      setMarked(new Set([...marked, ...ids]))
      setMessage(tx('marked', { count: ids.length }))
    } catch (e) {
      const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : tx('saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <section aria-label={tx('reviewHeading')} className="flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 ref={top} tabIndex={-1} className="text-lg font-semibold">
            {tx('reviewHeading')}
          </h2>
          <Button onClick={onClose}>{tx('closeReview')}</Button>
        </div>
        <div className="flex flex-col gap-1 text-muted">
          <p>{tx('reviewRule')}</p>
          <p>{tx('reviewUnlocks')}</p>
          <p>{tx('reviewAgain')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label>
            {tx('reviewPaper')}
            <select
              value={paper}
              disabled={busy}
              onChange={(e) => {
                setPaper(e.target.value)
                setSkipped(new Set())
              }}
              className="ml-2 min-h-10 rounded-lg border border-line bg-app-bg px-3"
            >
              <option value="">{tx('allPapers')}</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <span className="text-muted">{tx('reviewLeft', { count: here.length })}</span>
        </div>
        <p role="status">{message}</p>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {current ? (
          <>
            <div>
              <p className="text-xs text-muted">
                {tx('reviewLine')} · {current.paper.title}
              </p>
              <p className="mt-1 break-words text-base font-semibold">{current.line.title}</p>
            </div>
            <ul
              aria-label={tx('reviewItems')}
              className="max-h-96 space-y-1 overflow-y-auto rounded border border-line p-3"
            >
              {current.items.map(({ node, depth }) => (
                <li key={node.id} className="break-words" style={{ paddingLeft: depth * 20 }}>
                  {node.title}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={busy} onClick={() => void mark(current)}>
                {tx('looksRight', { count: current.items.length })}
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  setMessage(null)
                  setError(null)
                  setSkipped(new Set([...skipped, current.line.id]))
                }}
              >
                {tx('skip')}
              </Button>
            </div>
          </>
        ) : (
          <p>{tx('noneLeft')}</p>
        )}
      </section>
    </Card>
  )
}
