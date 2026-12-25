import { useRef, useState } from 'react'
import { api, getCoverage, getProgress, type NodeCoverage } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'

type Weekly = {
  week_start: string
  quests: { key: string; done: number; target: number }[]
  badge_earned: boolean
  claimable: boolean
}

const labels: Record<string, string> = {
  checked_days: 'Days with a passed source check',
  checked_gates: 'Passed source checks',
  checked_minutes: 'Checked study minutes'
}

const palettes = [
  { label: 'Default', level: 1, color: 'var(--app-accent)' },
  { label: 'Jade', level: 2, color: '#70CBA9' },
  { label: 'Sunrise', level: 3, color: '#F3AF64' }
]

function Journey(): React.JSX.Element {
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [data, setData] = useState<{
    weekly: Weekly
    papers: NodeCoverage[]
    level: number
  } | null>(null)
  const [palette, setPalette] = useState(0)

  async function act(claim = false): Promise<void> {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(false)
    try {
      if (claim) {
        const weekly = await api<Weekly>('POST', '/gamification/weekly-quests/claim')
        setData((previous) => (previous ? { ...previous, weekly } : null))
      } else {
        const [weekly, coverage, progress] = await Promise.all([
          api<Weekly>('GET', '/gamification/weekly-quests'),
          getCoverage(),
          getProgress()
        ])
        setData({
          weekly,
          papers: coverage.filter((n) => n.kind === 'paper'),
          level: progress.level
        })
      }
    } catch {
      setData(null)
      setError(true)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const selected = palettes[palette].level <= (data?.level ?? 1) ? palettes[palette] : palettes[0]
  return (
    <Card className="space-y-4">
      <h2 className="text-xl font-semibold">Weekly quests and paper journey</h2>
      <p className="text-sm text-muted">
        Small steps count. Quests use retained, passed source checks.
      </p>
      <Button disabled={busy} onClick={() => void act()}>
        {data ? 'Refresh journey' : 'Show my journey'}
      </Button>
      {error && <p role="alert">Could not read your local journey. Try refreshing.</p>}
      {data && (
        <>
          <section aria-label="Weekly quests" className="space-y-2">
            <h3 className="font-semibold">Week of {data.weekly.week_start}</h3>
            <ul className="space-y-1">
              {data.weekly.quests.map((q) => (
                <li key={q.key}>
                  {labels[q.key] ?? 'Checked work'}: {q.done} / {q.target}
                </li>
              ))}
            </ul>
            {data.weekly.badge_earned && <p>Verified Week badge earned</p>}
            {data.weekly.claimable && (
              <Button disabled={busy} onClick={() => void act(true)}>
                Claim Verified Week badge
              </Button>
            )}
          </section>
          <section aria-label="Paper journey map" className="space-y-2">
            <h3 className="font-semibold">Paper journey map</h3>
            <p className="text-sm text-muted">Page-target coverage, not exam readiness.</p>
            {!data.papers.length && <p>No syllabus papers are loaded.</p>}
            <ul className="space-y-2">
              {data.papers.map((paper) => (
                <li key={paper.id} className="rounded-lg border border-line p-3">
                  <h4 className="font-semibold">{paper.title}</h4>
                  {paper.percent == null ? (
                    <p className="text-sm">
                      No target set · {paper.verified_pages} checked page units
                    </p>
                  ) : (
                    <>
                      <progress
                        className="w-full"
                        style={{ accentColor: selected.color }}
                        aria-label={`${paper.title} target coverage`}
                        max={100}
                        value={paper.percent}
                      />
                      <p className="text-sm">
                        {paper.percent}% covered · {100 - paper.percent}% remaining
                      </p>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <label>
              Journey colour{' '}
              <select
                value={palettes.indexOf(selected)}
                onChange={(e) => setPalette(Number(e.target.value))}
              >
                {palettes.map((item, index) => (
                  <option key={item.label} value={index} disabled={item.level > data.level}>
                    {item.label}
                    {item.level > data.level ? ` (level ${item.level})` : ''}
                  </option>
                ))}
              </select>
            </label>
          </section>
        </>
      )}
    </Card>
  )
}

export function StudyJourney(): React.JSX.Element | null {
  const { privacyPending, privacyUncertain, privacyRevision, annotationsLocked } = useGate()
  if (privacyPending || privacyUncertain || annotationsLocked) return null
  return <Journey key={privacyRevision} />
}
