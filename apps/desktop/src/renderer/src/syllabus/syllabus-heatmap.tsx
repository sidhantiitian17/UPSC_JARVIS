import { useState, type KeyboardEvent } from 'react'
import type { NodeCoverage, SyllabusNode } from '../api/client'
import { Card } from '../components/ui/card'
import { heatStatus, type HeatStatus } from './heat-status'

const STATUS = {
  green: {
    letter: 'G',
    name: 'Green',
    meaning: '75% or more verified',
    box: 'border-success bg-success/25'
  },
  amber: {
    letter: 'A',
    name: 'Amber',
    meaning: '40% to 74% verified',
    box: 'border-warning bg-warning/25'
  },
  red: {
    letter: 'R',
    name: 'Red',
    meaning: 'below 40% verified',
    box: 'border-danger bg-danger/25'
  },
  grey: {
    letter: '–',
    name: 'Grey',
    meaning: 'no page target, so not measured',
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
      <div role="group" aria-label={`${paper.title} heatmap`} className="mt-1 flex flex-wrap gap-1">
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
              aria-label={`${node.title}: ${s.name}, ${typeof percent === 'number' ? `${percent}% verified` : 'no page target'}`}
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
  const [chosenId, setChosenId] = useState<string | null>(null)
  const chosen = chosenId ? tree.flatMap(flatten).find((n) => n.id === chosenId) : undefined
  const c = chosen && coverage.get(chosen.id)
  const status = STATUS[heatStatus(c?.percent)]
  return (
    <Card>
      <section aria-label="Syllabus heatmap">
        <h2 className="text-lg font-semibold">Coverage heatmap</h2>
        <p className="mt-1 text-sm text-muted">
          Every syllabus item, from pages you verified against your page target.
        </p>
        <ul aria-label="Heatmap legend" className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {Object.values(STATUS).map((s) => (
            <li key={s.name} className="flex items-center gap-2">
              <span
                aria-hidden
                className={`inline-flex h-6 w-6 items-center justify-center rounded border text-xs font-semibold ${s.box}`}
              >
                {s.letter}
              </span>
              {s.name}: {s.meaning}
            </li>
          ))}
        </ul>
        <div role="status" className="mt-3 min-h-12 text-sm">
          {chosen ? (
            <>
              <p className="break-words font-medium">{chosen.title}</p>
              <p className="text-muted">
                {status.name} · {c?.verified_pages ?? 0} pages verified ·{' '}
                {typeof c?.percent === 'number' ? `${c.percent}% of the target` : 'no target set'}
                {chosen.target_pages ? ` · own target ${chosen.target_pages} pages` : ''}
              </p>
            </>
          ) : (
            <p className="text-muted">Choose a square to see the item it stands for.</p>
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
