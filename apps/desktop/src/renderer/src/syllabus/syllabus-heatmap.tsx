import { useEffect, useState, type KeyboardEvent } from 'react'
import { useSyllabusText } from '../i18n/screens/syllabus'
import { api, type NodeCoverage, type SyllabusNode } from '../api/client'
import { Card } from '../components/ui/card'
import { heatStatus, type HeatStatus } from './heat-status'

import { useGate } from '../gate/gate-host'

export function CheckedSyllabusHeatmap({
  tree,
  revision
}: {
  tree: SyllabusNode[]
  revision: number
}): React.JSX.Element | null {
  const gate = useGate()
  if (gate.annotationsLocked || gate.privacyPending || gate.privacyUncertain) return null
  return (
    <CheckedHeatmap key={`${gate.privacyRevision}:${gate.gateRevision}:${revision}`} tree={tree} />
  )
}

function CheckedHeatmap({ tree }: { tree: SyllabusNode[] }): React.JSX.Element {
  const tx = useSyllabusText()
  const [rows, setRows] = useState<NodeCoverage[] | null>(null)
  useEffect(() => {
    let current = true
    void api<NodeCoverage[]>('GET', '/coverage/heatmap')
      .then((result) => {
        if (current) setRows(Array.isArray(result) ? result : [])
      })
      .catch(() => {
        if (current) setRows([])
      })
    return () => {
      current = false
    }
  }, [])
  if (rows === null) return <p role="status">{tx('coverageLoading')}</p>
  if (!rows.length) return <p role="status">{tx('coverageUnavailable')}</p>
  const coverage = new Map(rows.map((row) => [row.id, row]))
  const matching = (nodes: SyllabusNode[]): SyllabusNode[] =>
    nodes.flatMap((node) => {
      const row = coverage.get(node.id)
      return row?.title === node.title && row.parent_id === node.parent_id
        ? [{ ...node, children: matching(node.children) }]
        : []
    })
  const currentTree = matching(tree)
  return currentTree.length ? (
    <SyllabusHeatmap tree={currentTree} coverage={coverage} />
  ) : (
    <p role="status">{tx('coverageUnavailable')}</p>
  )
}

const STATUS = {
  green: {
    letter: 'G',
    name: 'green',
    meaning: 'greenMeaning',
    box: 'border-success bg-success/25'
  },
  amber: {
    letter: 'A',
    name: 'amber',
    meaning: 'amberMeaning',
    box: 'border-warning bg-warning/25'
  },
  red: {
    letter: 'R',
    name: 'red',
    meaning: 'redMeaning',
    box: 'border-danger bg-danger/25'
  },
  grey: {
    letter: '–',
    name: 'grey',
    meaning: 'greyMeaning',
    box: 'border-line bg-surface-2'
  }
} as const satisfies Record<HeatStatus, object>

const flatten = (node: SyllabusNode): SyllabusNode[] => [node, ...node.children.flatMap(flatten)]

const KEYS: Record<string, (at: number, last: number) => number> = {
  ArrowRight: (at, last) => Math.min(at + 1, last),
  ArrowLeft: (at) => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_, last) => last
}

/** One tab stop per paper; arrow keys move between its cells. */
function Paper({
  paper,
  coverage,
  chosen,
  onChoose
}: {
  paper: SyllabusNode
  coverage: Map<string, NodeCoverage>
  chosen: string | null
  onChoose: (node: SyllabusNode) => void
}): React.JSX.Element {
  const tx = useSyllabusText()
  const nodes = flatten(paper)
  const [stop, setStop] = useState(paper.id)
  const current = nodes.some((n) => n.id === stop) ? stop : paper.id

  function move(event: KeyboardEvent<HTMLButtonElement>, at: number): void {
    const next = KEYS[event.key]?.(at, nodes.length - 1)
    if (next === undefined || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    setStop(nodes[next].id)
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }

  return (
    <div className="mt-4">
      <h3 className="text-sm font-medium">{paper.title}</h3>
      <div
        role="group"
        aria-label={tx('paperHeatmap', { title: paper.title })}
        className="mt-1 flex flex-wrap gap-1"
      >
        {nodes.map((node, at) => {
          const percent = coverage.get(node.id)?.percent
          const s = STATUS[heatStatus(percent)]
          return (
            <button
              key={node.id}
              type="button"
              title={node.title}
              tabIndex={node.id === current ? 0 : -1}
              aria-pressed={node.id === chosen}
              aria-label={`${node.title}: ${tx(s.name)}, ${typeof percent === 'number' ? tx('percentVerified', { percent }) : tx('noPageTarget')}`}
              onFocus={() => setStop(node.id)}
              onKeyDown={(event) => move(event, at)}
              onClick={() => onChoose(node)}
              className={`h-7 w-7 rounded border text-xs font-semibold text-fg ${s.box} ${node.id === chosen ? 'ring-2 ring-info' : ''}`}
            >
              {s.letter}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function SyllabusHeatmap({
  tree,
  coverage
}: {
  tree: SyllabusNode[]
  coverage: Map<string, NodeCoverage>
}): React.JSX.Element {
  const tx = useSyllabusText()
  const [chosenId, setChosenId] = useState<string | null>(null)
  const chosen = chosenId ? tree.flatMap(flatten).find((n) => n.id === chosenId) : undefined
  const c = chosen && coverage.get(chosen.id)
  const status = STATUS[heatStatus(c?.percent)]
  return (
    <Card>
      <section aria-label={tx('heatmapAria')}>
        <h2 className="text-lg font-semibold">{tx('coverageHeading')}</h2>
        <p className="mt-1 text-sm text-muted">{tx('coverageMeaning')}</p>
        <p className="mt-1 text-sm text-muted">{tx('coverageParent')}</p>
        <ul aria-label={tx('legend')} className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {Object.values(STATUS).map((s) => (
            <li key={s.name} className="flex items-center gap-2">
              <span
                aria-hidden
                className={`inline-flex h-6 w-6 items-center justify-center rounded border text-xs font-semibold ${s.box}`}
              >
                {s.letter}
              </span>
              {tx(s.name)}: {tx(s.meaning)}
            </li>
          ))}
        </ul>
        <div role="status" className="mt-3 min-h-12 text-sm">
          {chosen ? (
            <>
              <p className="break-words font-medium">{chosen.title}</p>
              <p className="text-muted">
                {tx(status.name)} · {tx('pagesVerified', { pages: c?.verified_pages ?? 0 })} ·{' '}
                {typeof c?.percent === 'number'
                  ? tx('targetPercent', { percent: c.percent })
                  : tx('noTarget')}
                {c?.target_pages ? tx('checkedTarget', { pages: c.target_pages }) : ''}
              </p>
            </>
          ) : (
            <p className="text-muted">{tx('chooseSquare')}</p>
          )}
        </div>
        {tree.map((paper) => (
          <Paper
            key={paper.id}
            paper={paper}
            coverage={coverage}
            chosen={chosenId}
            onChoose={(node) => setChosenId(node.id)}
          />
        ))}
      </section>
    </Card>
  )
}
