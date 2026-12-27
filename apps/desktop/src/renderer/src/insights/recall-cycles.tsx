import { useInsightsText } from '../i18n/screens/insights'
import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Snapshot = {
  stage_days: number[]
  unassigned_cards: number
  groups: {
    node_id: string
    title: string
    eligible_cards: number
    unknown_cards: number
    anchored_cards: number
    stage_counts: number[]
    cards: { card_id: number; pyq_id: string; stage: number | null }[]
  }[]
  interpretation: string
}

export function RecallCycles(): React.JSX.Element {
  const t = useInsightsText()
  const [data, setData] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      setData(await api<Snapshot>('GET', '/review/recall-cycles'))
    } catch {
      setData(null)
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{t('cyclesTitle')}</h2>
          <p className="text-sm text-muted">{t('cyclesHint')}</p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? t('cyclesRefresh') : t('cyclesLoad')}
        </Button>
      </div>
      {busy && <p role="status">{t('cyclesLoading')}</p>}
      {error && <p role="alert">{t('cyclesError')}</p>}
      {data && (
        <div className="space-y-3" aria-live="polite">
          <p className="text-sm">{t('cyclesUnassigned', { count: data.unassigned_cards })}</p>
          {!data.groups.length && <p className="text-sm">{t('cyclesEmpty')}</p>}
          {data.groups.map((group) => (
            <section key={group.node_id} className="space-y-2 rounded-lg border border-line p-3">
              <h3 className="font-semibold">{group.title}</h3>
              <p className="text-sm">
                {t('cyclesGroup', {
                  anchored: group.anchored_cards,
                  eligible: group.eligible_cards,
                  unknown: group.unknown_cards
                })}
              </p>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {data.stage_days.map((days, i) => (
                  <li key={days} className="rounded-md border border-line p-2">
                    <p className="text-xs text-muted">{t('cyclesStage', { stage: i + 1, days })}</p>
                    <p className="font-semibold">
                      {t('cyclesCount', {
                        count: group.stage_counts[i],
                        total: group.eligible_cards
                      })}
                    </p>
                  </li>
                ))}
              </ul>
              <details>
                <summary className="cursor-pointer text-sm">{t('cyclesIndividual')}</summary>
                <ul className="mt-2 space-y-1 text-xs">
                  {group.cards.map((card) => (
                    <li key={card.card_id}>
                      {card.pyq_id}:{' '}
                      {card.stage === null
                        ? t('unknown')
                        : card.stage === 0
                          ? t('cyclesAnchored')
                          : t('cyclesReached', { stage: card.stage })}
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          ))}
          <p className="text-sm text-muted">{data.interpretation}</p>
        </div>
      )}
    </Card>
  )
}
