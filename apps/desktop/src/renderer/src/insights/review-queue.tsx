import { useInsightsText } from '../i18n/screens/insights'
import { useEffect, useState } from 'react'
import { getReviewStats, type ReviewStats } from '../api/client'
import { Card } from '../components/ui/card'

const isStats = (value: ReviewStats): boolean =>
  [
    value?.due_now,
    value?.daily_limit,
    value?.reviewed_today,
    value?.remaining_today,
    value?.total_cards
  ].every((n) => Number.isInteger(n))

export function ReviewQueueCard(): React.JSX.Element {
  const t = useInsightsText()
  const [stats, setStats] = useState<ReviewStats | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    getReviewStats()
      .then((value) => {
        if (!alive) return
        if (isStats(value)) setStats(value)
        else setFailed(true)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [])

  return (
    <Card role="region" aria-label={t('queueTitle')} className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">{t('queueTitle')}</h2>
      {failed && <p role="status">{t('queueError')}</p>}
      {stats && stats.total_cards === 0 && <p className="text-sm text-muted">{t('queueEmpty')}</p>}
      {stats && stats.total_cards > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <li className="font-semibold">{t('queueDue', { count: stats.due_now })}</li>
          <li>{t('queueReviewed', { done: stats.reviewed_today, total: stats.daily_limit })}</li>
          <li>{t('queueLeft', { count: stats.remaining_today })}</li>
          <li>{t('queueTotal', { count: stats.total_cards })}</li>
        </ul>
      )}
    </Card>
  )
}
