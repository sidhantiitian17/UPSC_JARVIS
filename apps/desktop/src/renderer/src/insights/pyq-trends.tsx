import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Trends = components['schemas']['TopicTrendsOut']

/** Topic (rows) by year (columns), shaded by count; numbers stay readable without colour. */
function Chart({ data }: { data: Trends }): React.JSX.Element {
  const max = Math.max(1, ...data.rows.flatMap((row) => Object.values(row.counts_by_year)))
  const columns = { gridTemplateColumns: `minmax(10rem, 2fr) repeat(${data.years.length}, 1fr)` }
  return (
    <div role="figure" aria-label="Topic by year chart" className="overflow-x-auto text-sm">
      <div className="grid gap-1 text-muted" style={columns} aria-hidden="true">
        <span>Topic</span>
        {data.years.map((year) => (
          <span key={year} className="text-center">
            {year}
          </span>
        ))}
      </div>
      {data.rows.map((row) => (
        <div key={row.id} className="mt-1 grid items-center gap-1" style={columns}>
          <span className="break-words" title={row.subject_title ?? undefined}>
            {row.title}
          </span>
          {data.years.map((year) => {
            const count = row.counts_by_year[String(year)] ?? 0
            const shade = Math.round((count / max) * 60)
            return (
              <span
                key={year}
                role="img"
                aria-label={`${row.title}, ${year}: ${count}`}
                className="rounded border border-line py-1 text-center tabular-nums"
                style={{
                  background: `color-mix(in srgb, var(--color-accent) ${shade}%, transparent)`
                }}
              >
                {count}
              </span>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** Accepted-tag inventory of the local Prelims GS-I sample, per topic and year. */
export function PyqTrendsCard(): React.JSX.Element {
  const [data, setData] = useState<Trends | null>(null)
  const [failed, setFailed] = useState(false)
  const [asTable, setAsTable] = useState(false)

  useEffect(() => {
    let alive = true
    api<Trends>('GET', '/pyq/topic-trends')
      .then((value) => {
        if (!alive) return
        if (Array.isArray(value?.rows) && Array.isArray(value.years)) setData(value)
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
          {data.rows.length === 0 ? (
            <p className="text-sm text-muted">
              No accepted tags yet. Suggest and accept tags in PYQ Lab to fill this in.
            </p>
          ) : (
            <>
              {data.level === 'subject' && (
                <p className="text-sm text-muted">No topic-level tags yet, so shown by subject.</p>
              )}
              <div>
                <Button onClick={() => setAsTable((value) => !value)}>
                  {asTable ? 'Show chart' : 'Show table'}
                </Button>
              </div>
              {asTable ? (
                <div className="overflow-x-auto">
                  <table aria-label="Questions per topic and year" className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-muted">
                        <th>Topic</th>
                        {data.years.map((year) => (
                          <th key={year}>{year}</th>
                        ))}
                        <th>Total</th>
                        <th>Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((row) => (
                        <tr key={row.id}>
                          <td>{row.title}</td>
                          {data.years.map((year) => (
                            <td key={year}>{row.counts_by_year[String(year)] ?? 0}</td>
                          ))}
                          <td>{row.total}</td>
                          <td>{`${row.share_pct}%`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Chart data={data} />
              )}
            </>
          )}
        </>
      )}
    </Card>
  )
}
