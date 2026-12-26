import { ReportWrong } from '../screens/platform-status'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { usePyqExplorerText } from '../i18n/screens/pyq-explorer'
import { Button } from '../components/ui/button'
import { CustomMockBuilder } from './custom-mock-builder'

type Paper = 'gs-paper-1' | 'csat'
type NodeKind = 'subject' | 'topic' | 'microtheme'
type Hit = {
  id: string
  revision: string
  paper: Paper
  year: number
  number: number
  stem: string
}
type Results = {
  items: Hit[]
  total: number
  years: number[]
  nodes: { id: string; title: string; kind: NodeKind }[]
}
const PAGE_SIZE = 25
const GROUPS: NodeKind[] = ['subject', 'topic', 'microtheme']
const control = 'mt-1 block w-full rounded-md border border-line bg-surface p-2 text-sm'

export function PyqExplorer({
  onBack,
  onMockStarted
}: {
  onBack: () => void
  onMockStarted?: () => void
}): React.JSX.Element {
  const text = usePyqExplorerText()
  const matchesRef = useRef<HTMLDivElement>(null)
  const [paper, setPaper] = useState<Paper>('gs-paper-1')
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [year, setYear] = useState('')
  const [node, setNode] = useState('')
  const [offset, setOffset] = useState(0)
  const [mockStartPending, setMockStartPending] = useState(false)
  const [retry, setRetry] = useState(0)
  const filters = new URLSearchParams({ paper, limit: String(PAGE_SIZE), offset: String(offset) })
  if (query) filters.set('q', query)
  if (year) filters.set('year', year)
  if (node) filters.set('node', node)
  const key = filters.toString()
  const [load, setLoad] = useState<{ key: string; retry: number; data: Results | null }>()
  const [facets, setFacets] = useState<Pick<Results, 'years' | 'nodes'> & { paper: Paper }>()
  const current = load?.key === key && load.retry === retry ? load : undefined
  const results = current?.data

  useEffect(() => {
    let active = true
    api<Results>('GET', `/pyq/explore?${key}`)
      .then((data) => {
        if (!active) return
        setFacets({ paper, years: data.years, nodes: data.nodes })
        setLoad({ key, retry, data })
      })
      .catch(() => active && setLoad({ key, retry, data: null }))
    return () => {
      active = false
    }
  }, [key, paper, retry])

  return (
    <section aria-labelledby="pyq-explorer-heading" className="space-y-5">
      <Button onClick={onBack} disabled={mockStartPending}>
        {text('back')}
      </Button>
      <div>
        <h1 id="pyq-explorer-heading" className="text-3xl font-semibold">
          {text('heading')}
        </h1>
        <p className="mt-1 text-muted">{text('intro')}</p>
      </div>
      <form
        aria-label={text('filters')}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault()
          if (mockStartPending) return
          setQuery(draft.trim())
          setOffset(0)
        }}
      >
        <label>
          {text('paper')}
          <select
            className={control}
            disabled={mockStartPending}
            value={paper}
            onChange={(event) => {
              setPaper(event.target.value === 'csat' ? 'csat' : 'gs-paper-1')
              setYear('')
              setNode('')
              setOffset(0)
            }}
          >
            <option value="gs-paper-1">{text('gs')}</option>
            <option value="csat">{text('csat')}</option>
          </select>
        </label>
        <label>
          {text('searchInput')}
          <input
            className={control}
            disabled={mockStartPending}
            type="search"
            maxLength={200}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <label>
          {text('year')}
          <select
            className={control}
            disabled={mockStartPending}
            value={year}
            onChange={(event) => {
              setYear(event.target.value)
              setOffset(0)
            }}
          >
            <option value="">{text('allYears')}</option>
            {facets?.paper === paper && facets.years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label>
          {text('syllabus')}
          <select
            className={control}
            disabled={mockStartPending}
            value={node}
            onChange={(event) => {
              setNode(event.target.value)
              setOffset(0)
            }}
          >
            <option value="">{text('allQuestions')}</option>
            {facets?.paper === paper &&
              GROUPS.map((kind) => {
                const nodes = facets.nodes.filter((n) => n.kind === kind)
                return nodes.length ? (
                  <optgroup key={kind} label={text(kind)}>
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </optgroup>
                ) : null
              })}
          </select>
        </label>
        <div className="flex items-end">
          <Button type="submit" disabled={mockStartPending}>
            {text('search')}
          </Button>
        </div>
      </form>
      {onMockStarted && (
        <CustomMockBuilder
          paper={paper}
          year={year}
          node={node}
          onStarted={onMockStarted}
          onStartPending={setMockStartPending}
        />
      )}
      <div role="status" aria-live="polite">
        {!current && text('loading')}
        {results &&
          (results.total ? (
            <Button
              variant="ghost"
              aria-controls="pyq-explorer-matches"
              className="underline"
              onClick={() => matchesRef.current?.focus()}
            >
              {text(results.total === 1 ? 'matchingOne' : 'matchingMany', { total: results.total })}
            </Button>
          ) : (
            text('noMatches')
          ))}
      </div>
      {current && !results && (
        <div role="alert">
          {text('error')} <Button onClick={() => setRetry(retry + 1)}>{text('retry')}</Button>
        </div>
      )}
      {results && results.total > 0 && (
        <div ref={matchesRef} id="pyq-explorer-matches" tabIndex={-1} className="space-y-3">
          <h2 className="sr-only">{text('matches')}</h2>
          <p className="text-sm text-muted">
            {text('showing', {
              first: results.items.length ? offset + 1 : 0,
              last: results.items.length ? offset + results.items.length : 0,
              total: results.total
            })}
          </p>
          <ol start={offset + 1} className="space-y-2">
            {results.items.map((question) => (
              <li key={question.id} className="rounded-lg border border-line p-3">
                <Link
                  className="text-sm font-semibold underline"
                  to={`/pyq/question/${encodeURIComponent(question.id)}?revision=${encodeURIComponent(question.revision)}`}
                >
                  {text('openQuestion', { year: question.year, number: question.number })}
                </Link>
                <p className="mt-1 whitespace-pre-wrap">{question.stem}</p>
                <ReportWrong kind="pyq" target={question.id} />
              </li>
            ))}
          </ol>
          {(offset > 0 || offset + PAGE_SIZE < results.total) && (
            <nav aria-label={text('pages')} className="flex gap-2">
              <Button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                {text('previous')}
              </Button>
              <Button
                disabled={offset + PAGE_SIZE >= results.total}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {text('next')}
              </Button>
            </nav>
          )}
        </div>
      )}
    </section>
  )
}
