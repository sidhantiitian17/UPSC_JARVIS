import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { RevisionPanel } from './revision-panel'

type Queue = components['schemas']['PracticeQueueOut']
type Entry = components['schemas']['PracticeQueueEntry']

function todayIst(): string {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)?.value)
    .join('-')
}

export function PracticeQueue(): React.JSX.Element {
  const [day, setDay] = useState(todayIst)
  const [result, setResult] = useState<Queue | null>(null)
  const [chosen, setChosen] = useState<Entry | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )

  async function load(page: number): Promise<void> {
    const generation = ++seq.current
    setBusy(true)
    setError(false)
    setResult(null)
    setChosen(null)
    try {
      const data = await api<Queue>(
        'GET',
        `/current-affairs/practice-queue?day=${encodeURIComponent(day)}&page=${page}`
      )
      if (generation === seq.current) setResult(data)
    } catch {
      if (generation === seq.current) setError(true)
    } finally {
      if (generation === seq.current) setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label="Daily linked passage practice">
      <h2 className="text-lg font-semibold">Daily linked passage practice</h2>
      <p className="text-sm text-muted">
        Only saved links, not verified files or article facts. No scheduling or study credit.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (day && !busy) void load(1)
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Practice publication date (IST)
          <input
            type="date"
            min="0002-01-01"
            max="9998-12-31"
            required
            value={day}
            className="rounded border border-line bg-app-bg p-2"
            onChange={(event) => {
              seq.current += 1
              setDay(event.currentTarget.value)
              setBusy(false)
              setResult(null)
              setChosen(null)
              setError(false)
            }}
          />
        </label>
        <Button type="submit" disabled={busy || !day}>
          Load linked practice
        </Button>
      </form>
      {busy && <p role="status">Loading linked metadata…</p>}
      {error && <p role="alert">Could not load saved linked practice.</p>}
      {result && (
        <div className="mt-3 space-y-3">
          <p className="text-sm">
            {result.total} saved headlines with passage links · Page {result.page}
          </p>
          {result.items.map((item) => (
            <div className="border-b border-line py-2" key={`${item.source_id}:${item.url}`}>
              <p className="font-medium">{item.title}</p>
              <p className="text-xs text-muted">
                {item.source_name} · {item.indexed_links} indexed links, {item.unresolved_links}{' '}
                unresolved links (file not yet checked)
              </p>
              <Button type="button" variant="secondary" onClick={() => setChosen(item)}>
                Choose {item.title}
              </Button>
            </div>
          ))}
          {result.items.length === 0 && (
            <p className="text-sm text-muted">No saved links on this page.</p>
          )}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={result.page <= 1}
              onClick={() => void load(result.page - 1)}
            >
              Previous practice page
            </Button>
            <Button
              type="button"
              disabled={!result.has_more}
              onClick={() => void load(result.page + 1)}
            >
              Next practice page
            </Button>
          </div>
          {chosen && (
            <div>
              <p className="font-medium">Selected: {chosen.title}</p>
              <RevisionPanel
                key={`${chosen.source_id}:${chosen.url}`}
                sourceId={chosen.source_id}
                url={chosen.url}
              />
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
