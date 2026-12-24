import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type TopicHeadlines = components['schemas']['SyllabusHeadlinesOut']

const indiaDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeZone: 'Asia/Kolkata'
})

export function SyllabusHeadlinesScreen({ nodeId }: { nodeId: string }): React.JSX.Element {
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<TopicHeadlines | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    void api<TopicHeadlines>(
      'GET',
      `/current-affairs/syllabus-headlines?node_id=${encodeURIComponent(nodeId)}&page=${page}`
    )
      .then((data) => {
        if (active) setResult(data)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [nodeId, page, refresh])

  function loadPage(nextPage: number): void {
    setError(false)
    setResult(null)
    setPage(nextPage)
    setRefresh((value) => value + 1)
  }

  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <Link to="/syllabus" className="text-sm text-accent underline">
        Back to syllabus
      </Link>
      <h1 className="text-2xl font-semibold">{result?.node_title ?? 'Linked headlines'}</h1>
      <p className="text-sm text-muted">
        Unverified local snapshot. Only your confirmed links to this exact syllabus node are
        included; no inferred article facts.
      </p>
      <Button type="button" variant="secondary" onClick={() => loadPage(page)}>
        Reload linked headlines
      </Button>
      {error ? (
        <p role="alert">The syllabus node is missing or saved headlines could not be loaded.</p>
      ) : !result ? (
        <p role="status">Loading saved linked headlines…</p>
      ) : (
        <Card>
          <p className="text-sm font-medium">
            {result.total} saved linked headlines · Page {result.page}
          </p>
          {!result.items.length && (
            <p className="mt-3 text-sm text-muted">No saved linked headlines on this page.</p>
          )}
          <ol className="divide-y divide-line">
            {result.items.map((item) => (
              <li key={`${item.source_id}:${item.url}`} className="py-3">
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-words text-accent underline"
                >
                  {item.title}
                </a>
                <p className="mt-1 text-xs text-muted">
                  {item.source_name} ·{' '}
                  <time dateTime={item.published_at}>
                    {indiaDate.format(new Date(item.published_at))}
                  </time>{' '}
                  IST
                </p>
              </li>
            ))}
          </ol>
          <div className="flex gap-2 pt-3">
            <Button type="button" disabled={page <= 1} onClick={() => loadPage(page - 1)}>
              Previous page
            </Button>
            <Button type="button" disabled={!result.has_more} onClick={() => loadPage(page + 1)}>
              Next page
            </Button>
          </div>
        </Card>
      )}
      <Link to="/ca" className="text-sm text-accent underline">
        Open general saved headline digest
      </Link>
    </section>
  )
}
