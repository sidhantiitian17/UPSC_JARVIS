import { useInsightsText } from '../i18n/screens/insights'
import { useRef, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type Snapshot = components['schemas']['RiskOut']
const percent = (value: number): string => `${Math.round(value * 1000) / 10}%`

export function ForgettingRisk(): React.JSX.Element {
  const t = useInsightsText()
  const [result, setResult] = useState<Snapshot | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)

  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )

  async function load(): Promise<void> {
    const id = ++sequence.current
    setBusy(true)
    setError(false)
    setResult(null)
    try {
      const value = await api<Snapshot>('GET', '/review/risk')
      if (id === sequence.current) setResult(value)
    } catch {
      if (id === sequence.current) setError(true)
    } finally {
      if (id === sequence.current) setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label={t('riskEstimates')}>
      <h2 className="text-xl font-semibold">{t('riskTitle')}</h2>
      <p className="mt-1 text-sm text-muted">{t('riskEstimateHint')}</p>
      <Button
        className="mt-3"
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => void load()}
      >
        {t('riskLoad')}
      </Button>
      {busy && (
        <p role="status" className="mt-2">
          {t('riskLoading')}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-danger">
          {t('riskError')}
        </p>
      )}
      {result && (
        <div className="mt-4 space-y-3">
          <p className="text-sm">
            {t('riskCardSummary', {
              cards: result.total_cards,
              target: percent(result.target_retention)
            })}
          </p>
          <p className="text-xs text-muted">
            {t('riskSnapshot', { date: result.as_of, nodes: result.nodes_without_cards })}
          </p>
          {!result.groups.length && <p className="text-sm text-muted">{t('riskEmpty')}</p>}
          <ul className="space-y-2">
            {result.groups.map((group) => (
              <li key={group.node_id ?? 'unassigned'} className="rounded-lg border border-line p-3">
                <h3 className="font-medium">{group.title}</h3>
                <p className="text-xs text-muted">
                  {group.node_reviewed === null
                    ? t('riskAssignmentUnavailable')
                    : group.node_reviewed
                      ? t('riskOwnerReviewed')
                      : t('riskDraft')}{' '}
                  {t('riskCards', { count: group.cards })}
                </p>
                <p className="mt-2 text-sm">
                  {group.mean_retrievability === null
                    ? t('riskNoEstimate')
                    : t('riskMean', { pct: percent(group.mean_retrievability) })}
                </p>
                <p className="text-xs text-muted">
                  {t('riskGroupCounts', {
                    modeled: group.modeled,
                    unknown: group.unknown,
                    below: group.below_target,
                    due: group.due_now
                  })}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
