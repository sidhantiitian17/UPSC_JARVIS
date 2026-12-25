import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

function duration(seconds: number): string {
  if (!seconds) return '—'
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return [minutes && minutes + 'm', remainder && remainder + 's'].filter(Boolean).join(' ')
}

function today(): string {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  ].join('-')
}

export default function FocusDay(): React.JSX.Element {
  const [day, setDay] = useState(today)
  const [result, setResult] = useState<components['schemas']['FocusDayView']>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function load(): Promise<void> {
    setResult(undefined)
    setFailed(false)
    setBusy(true)
    try {
      setResult(await api('GET', '/focus/day?day=' + encodeURIComponent(day)))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3 text-sm">
      <h2 className="text-xl font-semibold">Where did my day go?</h2>
      <p>
        Local clock · estimates from five-second Focus Guard samples during focus blocks only.
        Unobserved time includes gaps and hours outside blocks, not assumed distraction or study.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label>
          Local date{' '}
          <input
            className="rounded-lg border border-line bg-app-bg p-2"
            type="date"
            value={day}
            disabled={busy}
            onChange={(e) => {
              setDay(e.currentTarget.value)
              setResult(undefined)
              setFailed(false)
            }}
          />
        </label>
        <Button disabled={busy || !day} onClick={() => void load()}>
          Show day
        </Button>
      </div>
      {failed && <p role="alert">Could not load this day. Try again.</p>}
      {result && !result.enabled && (
        <p role="status">Focus Guard is off. Enable it in Settings to see samples.</p>
      )}
      {result?.enabled && (
        <div className="overflow-x-auto">
          <table className="w-full text-right tabular-nums">
            <caption className="text-left text-muted">{day} · estimated duration per hour</caption>
            <thead>
              <tr>
                {['Hour', 'Study', 'Neutral', 'Distraction', 'Unobserved'].map((label) => (
                  <th key={label} scope="col" className="p-2">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.hours.map(({ study, neutral, distraction }, i) => {
                const missing = 3600 - study - neutral - distraction
                return (
                  <tr key={i} className={missing === 3600 ? 'text-muted' : 'bg-surface-2'}>
                    <th scope="row" className="p-1">
                      {String(i).padStart(2, '0')}:00
                    </th>
                    {[study, neutral, distraction, missing].map((value, col) => (
                      <td key={col} className="px-2">
                        {duration(value)}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
