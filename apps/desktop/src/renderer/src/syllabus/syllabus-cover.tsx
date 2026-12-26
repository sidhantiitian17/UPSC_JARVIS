import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { useCoverText } from '../i18n/screens/syllabus-cover'
import {
  byParent,
  linesToReview,
  papersInOrder,
  type Cover,
  type CoverNode,
  type CoverTree
} from './cover-model'
import { CoverReview } from './cover-review'

type Filter = 'all' | CoverNode['status']

/** The count of microthemes in this state here and below. */
const inState = (node: CoverNode, filter: Filter): number =>
  filter === 'all' ? node.units : node[filter]

export function SyllabusCover({
  revision,
  onReviewed
}: {
  revision: number
  onReviewed: () => Promise<void>
}): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  return (
    <LoadedCover
      key={`${gate.privacyRevision}:${gate.gateRevision}`}
      revision={revision}
      onReviewed={onReviewed}
    />
  )
}

function LoadedCover({
  revision,
  onReviewed
}: {
  revision: number
  onReviewed: () => Promise<void>
}): React.JSX.Element {
  const tx = useCoverText()
  const [cover, setCover] = useState<Cover | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [paperId, setPaperId] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)

  useEffect(() => {
    let alive = true
    api<Cover>('GET', '/coverage/microthemes')
      .then((found) => {
        if (!alive) return
        setCover(found)
        setFailed(false)
      })
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [tries, revision])

  const tree = useMemo(() => byParent(cover?.nodes ?? []), [cover])
  if (failed)
    return (
      <Card className="flex flex-col items-start gap-3">
        <p role="alert" className="text-sm text-danger">
          {tx('failed')}
        </p>
        <Button onClick={() => setTries(tries + 1)}>{tx('retry')}</Button>
      </Card>
    )
  if (!cover) return <p role="status">{tx('loading')}</p>
  if (!cover.available || !cover.roster_sha256) return <p role="status">{tx('unavailable')}</p>

  const papers = papersInOrder(cover.nodes)
  const paper = papers.find((p) => p.id === paperId)
  const total = (
    name: 'units' | 'covered' | 'started' | 'untouched' | 'covered_without_pyq'
  ): number => papers.reduce((sum, p) => sum + p[name], 0)
  const left = linesToReview(cover.nodes).length

  if (reviewing)
    return (
      <CoverReview
        cover={cover}
        onClose={() => {
          setReviewing(false)
          setTries(tries + 1)
          void onReviewed().catch(() => undefined)
        }}
      />
    )
  return (
    <Card>
      <section aria-label={tx('heading')} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{tx('heading')}</h2>
          {left > 0 ? (
            <Button onClick={() => setReviewing(true)}>{tx('startReview', { count: left })}</Button>
          ) : (
            <p className="text-sm text-muted">{tx('reviewDone')}</p>
          )}
        </div>
        <div className="text-sm">
          <p className="font-medium">
            {tx('totals', {
              covered: total('covered'),
              started: total('started'),
              untouched: total('untouched'),
              units: total('units')
            })}
          </p>
          {total('covered_without_pyq') > 0 && (
            <p className="mt-1">{tx('withoutPyq', { count: total('covered_without_pyq') })}</p>
          )}
          <p className="mt-1 text-muted">{tx('meaning')}</p>
          <p className="mt-1 text-muted">{tx('coveredRule')}</p>
        </div>
        {paper ? (
          <Paper key={paper.id} paper={paper} tree={tree} onBack={() => setPaperId(null)} />
        ) : (
          <ul aria-label={tx('papers')} className="flex flex-col divide-y divide-line">
            {papers.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <button
                    type="button"
                    aria-label={tx('openPaper', { title: p.title })}
                    onClick={() => setPaperId(p.id)}
                    className="min-h-8 text-left font-medium text-accent underline underline-offset-4"
                  >
                    {p.title}
                  </button>
                  <Counts node={p} />
                </div>
                <Bar node={p} />
                <p className="text-xs text-muted">
                  {tx('steps', {
                    read: p.read,
                    recalled: p.recalled,
                    tried: p.tried,
                    revised: p.revised
                  })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Card>
  )
}

function Counts({ node }: { node: CoverNode }): React.JSX.Element {
  const tx = useCoverText()
  return (
    <span className="text-xs text-muted">
      {tx('counts', { covered: node.covered, started: node.started, untouched: node.untouched })}
    </span>
  )
}

function Bar({ node }: { node: CoverNode }): React.JSX.Element {
  const tx = useCoverText()
  const share = (part: number): string => `${node.units ? (100 * part) / node.units : 0}%`
  return (
    <div
      role="img"
      aria-label={tx('bar', {
        title: node.title,
        covered: node.covered,
        started: node.started,
        untouched: node.untouched
      })}
      className="flex h-2 w-full overflow-hidden rounded-full bg-surface-2"
    >
      <div className="bg-success" style={{ width: share(node.covered) }} />
      <div className="bg-warning" style={{ width: share(node.started) }} />
    </div>
  )
}

function linesIn(tree: CoverTree, paper: CoverNode): { heading: string; lines: CoverNode[] }[] {
  const groups: { heading: string; lines: CoverNode[] }[] = []
  const walk = (node: CoverNode, path: string[]): void => {
    if (node.line || node.unit) {
      const heading = path.join(' › ')
      if (groups.at(-1)?.heading !== heading) groups.push({ heading, lines: [] })
      groups.at(-1)!.lines.push(node)
      return
    }
    for (const child of tree.get(node.id) ?? []) walk(child, [...path, node.title])
  }
  for (const child of tree.get(paper.id) ?? []) walk(child, [])
  return groups
}

const FILTERS = [
  ['all', 'showAll'],
  ['untouched', 'showUntouched'],
  ['started', 'showStarted'],
  ['covered', 'showCovered']
] as const

function Paper({
  paper,
  tree,
  onBack
}: {
  paper: CoverNode
  tree: CoverTree
  onBack: () => void
}): React.JSX.Element {
  const tx = useCoverText()
  const [filter, setFilter] = useState<Filter>('all')
  const groups = linesIn(tree, paper)
    .map((g) => ({ ...g, lines: g.lines.filter((line) => inState(line, filter) > 0) }))
    .filter((g) => g.lines.length > 0)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-semibold">{paper.title}</h3>
          <Counts node={paper} />
        </div>
        <Button onClick={onBack}>{tx('allPapers')}</Button>
      </div>
      <Bar node={paper} />
      <label className="text-sm">
        {tx('show')}
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value as Filter)}
          className="ml-2 min-h-10 rounded-lg border border-line bg-app-bg px-3"
        >
          {FILTERS.map(([value, label]) => (
            <option key={value} value={value}>
              {tx(label)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted">{tx('draftNote')}</p>
      {groups.length === 0 && <p role="status">{tx('nothing')}</p>}
      <div role="group" aria-label={tx('lines', { title: paper.title })}>
        {groups.map((group) => (
          <div key={group.heading || paper.id} className="mt-3">
            {group.heading && <h4 className="text-sm font-semibold text-muted">{group.heading}</h4>}
            {group.lines.map((line) => (
              <details key={line.id} className="border-t border-line py-2">
                <summary className="cursor-pointer text-sm">
                  <span className="font-semibold">{line.title}</span>{' '}
                  <span className="mt-1 block pl-4">
                    <Counts node={line} />
                  </span>
                </summary>
                <Items node={line} tree={tree} filter={filter} />
              </details>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function Items({
  node,
  tree,
  filter
}: {
  node: CoverNode
  tree: CoverTree
  filter: Filter
}): React.JSX.Element {
  const tx = useCoverText()
  const below = (tree.get(node.id) ?? []).filter((child) => inState(child, filter) > 0)
  return (
    <>
      {node.own_records > 0 && (
        <p className="mt-2 pl-4 text-xs text-warning">
          {tx('ownRecords', { count: node.own_records })}
        </p>
      )}
      <ul className="mt-1 flex flex-col gap-1 pl-4">
        {(node.unit ? [node] : below).map((child) =>
          child.unit ? (
            <Unit key={child.id} node={child} />
          ) : (
            <li key={child.id} className="mt-2">
              <p className="text-sm font-medium">
                {child.title} <Counts node={child} />
              </p>
              <Items node={child} tree={tree} filter={filter} />
            </li>
          )
        )}
      </ul>
    </>
  )
}

const STEPS = ['read', 'recalled', 'tried', 'revised'] as const

function Unit({ node }: { node: CoverNode }): React.JSX.Element {
  const tx = useCoverText()
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded border border-line px-3 py-2 text-sm">
      <span className="min-w-48 flex-1 break-words">
        {node.title}
        {!node.reviewed && (
          <span className="ml-2 rounded border border-line px-1.5 text-xs text-muted">
            {tx('draft')}
          </span>
        )}
      </span>
      <span className="flex flex-wrap gap-1">
        {STEPS.map((step) => {
          const done = node[step] > 0
          const label = step === 'tried' && !done && node.pyq_tagged === 0 ? 'noQuestion' : step
          return (
            <span
              key={step}
              className={`rounded border px-2 text-xs ${done ? 'border-success bg-success/25 text-fg' : 'border-line text-muted'}`}
            >
              <span aria-hidden>{done ? '✓ ' : ''}</span>
              {tx(label)}
              <span className="sr-only">: {tx(done ? 'done' : 'notDone')}</span>
            </span>
          )
        })}
      </span>
    </li>
  )
}
