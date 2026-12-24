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
    <Card role="region" aria-label="Revision queue" className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">Revision queue</h2>
      {failed && <p role="status">Revision queue counts unavailable.</p>}
      {stats && stats.total_cards === 0 && (
        <p className="text-sm text-muted">No revision cards yet.</p>
      )}
      {stats && stats.total_cards > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <li className="font-semibold">{`${stats.due_now} due now`}</li>
          <li>{`${stats.reviewed_today} of ${stats.daily_limit} reviewed today`}</li>
          <li>{`${stats.remaining_today} left in today’s limit`}</li>
          <li>{`${stats.total_cards} cards in total`}</li>
        </ul>
      )}
    </Card>
  )
}
