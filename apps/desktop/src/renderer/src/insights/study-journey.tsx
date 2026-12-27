import { useInsightsText, type InsightsKey } from '../i18n/screens/insights'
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

const labels: Record<string, InsightsKey | undefined> = {
  checked_days: 'questDays',
  checked_gates: 'questGates',
  checked_minutes: 'questMinutes'
}

const palettes = [
  { label: 'journeyDefault', level: 1, color: 'var(--app-accent)' },
  { label: 'journeyJade', level: 2, color: '#70CBA9' },
  { label: 'journeySunrise', level: 3, color: '#F3AF64' }
] as const

function Journey(): React.JSX.Element {
  const t = useInsightsText()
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
      <h2 className="text-xl font-semibold">{t('journeyTitle')}</h2>
      <p className="text-sm text-muted">{t('journeyHint')}</p>
      <Button disabled={busy} onClick={() => void act()}>
        {data ? t('journeyRefresh') : t('journeyShow')}
      </Button>
      {error && <p role="alert">{t('journeyError')}</p>}
      {data && (
        <>
          <section aria-label={t('journeyWeekly')} className="space-y-2">
            <h3 className="font-semibold">{t('journeyWeek', { date: data.weekly.week_start })}</h3>
            <ul className="space-y-1">
              {data.weekly.quests.map((q) => (
                <li key={q.key}>
                  {t(labels[q.key] ?? 'questOther')}: {q.done} / {q.target}
                </li>
              ))}
            </ul>
            {data.weekly.badge_earned && <p>{t('journeyBadge')}</p>}
            {data.weekly.claimable && (
              <Button disabled={busy} onClick={() => void act(true)}>
                {t('journeyClaim')}
              </Button>
            )}
          </section>
          <section aria-label={t('journeyMap')} className="space-y-2">
            <h3 className="font-semibold">{t('journeyMap')}</h3>
            <p className="text-sm text-muted">{t('journeyMapHint')}</p>
            {!data.papers.length && <p>{t('journeyNoPapers')}</p>}
            <ul className="space-y-2">
              {data.papers.map((paper) => (
                <li key={paper.id} className="rounded-lg border border-line p-3">
                  <h4 className="font-semibold">{paper.title}</h4>
                  {paper.percent == null ? (
                    <p className="text-sm">
                      {t('journeyNoTarget', { pages: paper.verified_pages })}
                    </p>
                  ) : (
                    <>
                      <progress
                        className="w-full"
                        style={{ accentColor: selected.color }}
                        aria-label={t('journeyCoverage', { title: paper.title })}
                        max={100}
                        value={paper.percent}
                      />
                      <p className="text-sm">
                        {t('journeyProgress', {
                          done: paper.percent,
                          remaining: 100 - paper.percent
                        })}
                      </p>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <label>
              {t('journeyColor')}{' '}
              <select
                value={palettes.indexOf(selected)}
                onChange={(e) => setPalette(Number(e.target.value))}
              >
                {palettes.map((item, index) => (
                  <option key={t(item.label)} value={index} disabled={item.level > data.level}>
                    {t(item.label)}
                    {item.level > data.level ? t('journeyLevel', { level: item.level }) : ''}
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
