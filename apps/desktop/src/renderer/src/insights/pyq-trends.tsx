import { useEffect, useState } from 'react'
import { getPyqTrends, type PyqTrends } from '../api/client'
import { Card } from '../components/ui/card'

/** Accepted-tag inventory of the local Prelims GS-I sample, per subject and year. */
export function PyqTrendsCard(): React.JSX.Element {
  const [data, setData] = useState<PyqTrends | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    getPyqTrends()
      .then((value) => {
        if (!alive) return
        if (Array.isArray(value?.subjects) && Array.isArray(value.years)) setData(value)
        else setFailed(true)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [])

  return (
    <Card role="region" aria-label="PYQ tags by year" className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">PYQ tags by year</h2>
      <p className="text-sm text-muted">
        Counts of your accepted tags in the local Prelims GS-I sample, not official weightage. A
        question with several tags is split between them.
      </p>
      {failed && <p role="status">PYQ tag inventory unavailable.</p>}
      {data && (
        <>
          {data.questions_with_text > 0 && (
            <p className="text-sm">
              {`${data.tagged_questions} of ${data.questions_with_text} readable questions have accepted tags (${data.tagged_pct ?? 0}%).`}
            </p>
          )}
          {data.subjects.length === 0 ? (
            <p className="text-sm text-muted">
              No accepted tags yet. Suggest and accept tags in PYQ Lab to fill this in.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table aria-label="Questions per subject and year" className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted">
                    <th>Subject</th>
                    {data.years.map((year) => (
                      <th key={year}>{year}</th>
                    ))}
                    <th>Total</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {data.subjects.map((s) => (
                    <tr key={s.id}>
                      <td>{s.title}</td>
                      {data.years.map((year) => (
                        <td key={year}>{s.counts_by_year[String(year)] ?? 0}</td>
                      ))}
                      <td>{s.total}</td>
                      <td>{`${s.share_pct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
