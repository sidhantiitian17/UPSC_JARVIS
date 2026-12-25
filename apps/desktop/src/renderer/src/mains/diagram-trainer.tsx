import { useEffect, useId, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type TemplateId = 'flowchart' | 'hub' | 'comparison' | 'timeline'
type Node = { field: string; initial: string; x: number; y: number }
type Template = {
  title: string
  guidance: string
  relation: string
  nodes: Node[]
  edges: [number, number][]
}
const NODE_WIDTH = 130
const NODE_HEIGHT = 42
const MAX_LABEL = 24
const SKETCH_LIMITS = [60, 90, 120] as const
type SketchLimit = (typeof SKETCH_LIMITS)[number]
type Sketch =
  | { phase: 'free' }
  | { phase: 'running'; startedAt: number; deadline: number; remainingSeconds: number }
  | { phase: 'review'; elapsedSeconds: number; timedOut: boolean }

export type DiagramIntent = 'sequence' | 'dimensions' | 'comparison' | 'chronology'
const SUGGESTIONS: Record<DiagramIntent, { template: TemplateId; reason: string }> = {
  sequence: {
    template: 'flowchart',
    reason: 'The answer must show causes or steps leading to an outcome.'
  },
  dimensions: {
    template: 'hub',
    reason: 'The answer must group distinct dimensions around one issue.'
  },
  comparison: {
    template: 'comparison',
    reason: 'The answer must weigh options against shared criteria.'
  },
  chronology: {
    template: 'timeline',
    reason: 'The answer must show how something changed over time.'
  }
}
export function suggestDiagram(intent: DiagramIntent): { template: TemplateId; reason: string } {
  return SUGGESTIONS[intent]
}

function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function reviewSketch(
  sketch: Extract<Sketch, { phase: 'running' }>,
  now: number
): Extract<Sketch, { phase: 'review' }> {
  return {
    phase: 'review',
    elapsedSeconds: Math.floor((Math.min(now, sketch.deadline) - sketch.startedAt) / 1000),
    timedOut: now >= sketch.deadline
  }
}

const TEMPLATES: Record<TemplateId, Template> = {
  flowchart: {
    title: 'Flowchart',
    guidance:
      'Use it for a sequence of causes or steps. Give each box one action and show why the next follows.',
    relation: 'First step leads to second step, then to third step.',
    nodes: [
      { field: 'First step', initial: 'Cause', x: 78, y: 105 },
      { field: 'Second step', initial: 'Mechanism', x: 230, y: 105 },
      { field: 'Third step', initial: 'Outcome', x: 382, y: 105 }
    ],
    edges: [
      [0, 1],
      [1, 2]
    ]
  },
  hub: {
    title: 'Hub-and-spoke',
    guidance:
      'Use it to group distinct dimensions around one central issue. Each spoke should contribute a different idea, not repeat the hub.',
    relation: 'Central issue connects to four distinct dimensions.',
    nodes: [
      { field: 'Central issue', initial: 'Issue', x: 230, y: 105 },
      { field: 'Top left dimension', initial: 'Social', x: 78, y: 36 },
      { field: 'Top right dimension', initial: 'Economic', x: 382, y: 36 },
      { field: 'Bottom left dimension', initial: 'Ethical', x: 78, y: 174 },
      { field: 'Bottom right dimension', initial: 'Institutional', x: 382, y: 174 }
    ],
    edges: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4]
    ]
  },
  comparison: {
    title: 'Comparison',
    guidance:
      'Use it to weigh two approaches against the same criterion. Under each option, note one concise difference or trade-off.',
    relation: 'Both options relate to one shared criterion.',
    nodes: [
      { field: 'Shared criterion', initial: 'Criterion', x: 230, y: 40 },
      { field: 'First option', initial: 'Option A', x: 115, y: 155 },
      { field: 'Second option', initial: 'Option B', x: 345, y: 155 }
    ],
    edges: [
      [0, 1],
      [0, 2]
    ]
  },
  timeline: {
    title: 'Timeline',
    guidance:
      'Use it to show a chronological sequence. Put events in order; leave unknown dates unspecified rather than inventing them.',
    relation: 'Three milestones in chronological order.',
    nodes: [
      { field: 'Earlier milestone', initial: 'Earlier', x: 78, y: 76 },
      { field: 'Middle milestone', initial: 'Turning point', x: 230, y: 76 },
      { field: 'Later milestone', initial: 'Later', x: 382, y: 76 }
    ],
    edges: []
  }
}

function Diagram({
  template,
  kind,
  labels
}: {
  template: Template
  kind: TemplateId
  labels: string[]
}): React.JSX.Element {
  const arrow = useId()
  const visibleLabels = labels.map((value) => value.trim() || 'Unlabelled')
  return (
    <svg
      role="img"
      aria-label={`${template.title}: ${template.relation} ${template.nodes.map((node, i) => `${node.field}: ${visibleLabels[i]}`).join('; ')}`}
      viewBox="0 0 460 210"
      className="block w-full max-w-xl text-fg"
      focusable="false"
    >
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" className="fill-current" />
        </marker>
        {template.nodes.map((node, i) => (
          <clipPath key={node.field} id={`${arrow}-node-${i}`}>
            <rect
              x={node.x - NODE_WIDTH / 2 + 7}
              y={node.y - NODE_HEIGHT / 2 + 4}
              width={NODE_WIDTH - 14}
              height={NODE_HEIGHT - 8}
            />
          </clipPath>
        ))}
      </defs>
      {template.edges.map(([from, to]) => {
        const a = template.nodes[from]
        const b = template.nodes[to]
        return (
          <line
            key={`${from}-${to}`}
            x1={kind === 'flowchart' ? a.x + NODE_WIDTH / 2 : a.x}
            y1={a.y}
            x2={kind === 'flowchart' ? b.x - NODE_WIDTH / 2 - 2 : b.x}
            y2={b.y}
            stroke="currentColor"
            strokeWidth="2"
            markerEnd={kind === 'flowchart' ? `url(#${arrow})` : undefined}
          />
        )
      })}
      {kind === 'timeline' && (
        <>
          <line
            x1="78"
            y1="144"
            x2="382"
            y2="144"
            stroke="currentColor"
            strokeWidth="2"
            markerEnd={`url(#${arrow})`}
          />
          {template.nodes.map((node) => (
            <g key={node.field}>
              <line
                x1={node.x}
                y1={node.y + NODE_HEIGHT / 2}
                x2={node.x}
                y2="144"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <circle cx={node.x} cy="144" r="5" className="fill-current" />
            </g>
          ))}
        </>
      )}
      {template.nodes.map((node, i) => (
        <g key={node.field}>
          <title>{visibleLabels[i]}</title>
          <rect
            x={node.x - NODE_WIDTH / 2}
            y={node.y - NODE_HEIGHT / 2}
            width={NODE_WIDTH}
            height={NODE_HEIGHT}
            rx="7"
            className="fill-surface-2 stroke-current"
            strokeWidth="1.5"
          />
          <text
            x={node.x}
            y={node.y + 1}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-current text-[12px] font-medium"
            clipPath={`url(#${arrow}-node-${i})`}
            textLength={visibleLabels[i].length > 12 ? NODE_WIDTH - 14 : undefined}
            lengthAdjust="spacingAndGlyphs"
          >
            {visibleLabels[i]}
          </text>
        </g>
      ))}
    </svg>
  )
}

export function DiagramTrainer(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<TemplateId>('flowchart')
  const template = TEMPLATES[kind]
  const defaults = (): string[] => template.nodes.map((node) => node.initial)
  const [labels, setLabels] = useState<string[]>(() =>
    TEMPLATES.flowchart.nodes.map((node) => node.initial)
  )
  const [limit, setLimit] = useState<SketchLimit>(60)
  const [intent, setIntent] = useState<DiagramIntent>('sequence')
  const [sketch, setSketch] = useState<Sketch>({ phase: 'free' })
  const deadline = sketch.phase === 'running' ? sketch.deadline : undefined

  useEffect(() => {
    if (deadline === undefined) return
    const interval = window.setInterval(() => {
      const now = performance.now()
      setSketch((current) => {
        if (current.phase !== 'running' || current.deadline !== deadline) return current
        if (now >= deadline) return reviewSketch(current, now)
        const remainingSeconds = Math.ceil((deadline - now) / 1000)
        return remainingSeconds === current.remainingSeconds
          ? current
          : { ...current, remainingSeconds }
      })
    }, 200)
    return () => window.clearInterval(interval)
  }, [deadline])

  function startSketch(): void {
    if (sketch.phase !== 'free') return
    const startedAt = performance.now()
    setLabels(template.nodes.map(() => ''))
    setSketch({
      phase: 'running',
      startedAt,
      deadline: startedAt + limit * 1000,
      remainingSeconds: limit
    })
  }

  function editLabel(index: number, value: string, now: number): void {
    if (sketch.phase === 'review') return
    if (sketch.phase === 'running' && now >= sketch.deadline) {
      setSketch(reviewSketch(sketch, now))
      return
    }
    setLabels((current) => current.map((label, i) => (i === index ? value : label)))
  }

  return (
    <Card role="region" aria-label="Diagram trainer">
      <Button
        variant="ghost"
        className="w-full justify-between px-0 text-left"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          setSketch({ phase: 'free' })
          setLimit(60)
          setKind('flowchart')
          setLabels(TEMPLATES.flowchart.nodes.map((node) => node.initial))
        }}
      >
        Diagram trainer
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-4">
          <p className="text-sm text-muted">
            Practice a mental sketch or make a temporary one here. No answer, score or XP is
            created. Labels stay on this screen until reset, switching templates or closing. Closing
            during a timed sketch discards the sketch and timer.
          </p>
          <label className="block text-sm font-medium">
            Diagram template
            <select
              className="mt-1 min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
              value={kind}
              disabled={sketch.phase !== 'free'}
              onChange={(event) => {
                if (sketch.phase !== 'free') return
                const next = event.target.value as TemplateId
                setKind(next)
                setLabels(TEMPLATES[next].nodes.map((node) => node.initial))
              }}
            >
              {Object.entries(TEMPLATES).map(([id, t]) => (
                <option key={id} value={id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-sm font-medium">
              What must the diagram show?
              <select
                className="mt-1 block min-h-10 rounded-lg border border-line bg-surface-2 px-3"
                value={intent}
                disabled={sketch.phase !== 'free'}
                onChange={(event) => setIntent(event.target.value as DiagramIntent)}
              >
                <option value="sequence">Causes or steps</option>
                <option value="dimensions">Dimensions of an issue</option>
                <option value="comparison">Compare options</option>
                <option value="chronology">Change over time</option>
              </select>
            </label>
            <Button
              disabled={sketch.phase !== 'free'}
              onClick={() => {
                const next = suggestDiagram(intent).template
                setKind(next)
                setLabels(TEMPLATES[next].nodes.map((node) => node.initial))
              }}
            >
              Suggest diagram
            </Button>
            <p role="status" className="text-sm text-muted">
              Suggested: {TEMPLATES[suggestDiagram(intent).template].title} —{' '}
              {suggestDiagram(intent).reason} Suggestion and labels are transient; nothing is saved
              automatically.
            </p>
          </div>
          <section
            aria-label="Timed sketch"
            className="flex flex-wrap items-end justify-between gap-3 border-y border-line py-3"
          >
            <label className="block text-sm font-medium">
              Sketch time limit
              <select
                className="mt-1 block min-h-10 rounded-lg border border-line bg-surface-2 px-3"
                value={limit}
                disabled={sketch.phase !== 'free'}
                onChange={(event) => {
                  if (sketch.phase !== 'free') return
                  const next = SKETCH_LIMITS.find((value) => String(value) === event.target.value)
                  if (next !== undefined) setLimit(next)
                }}
              >
                {SKETCH_LIMITS.map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {seconds} seconds
                  </option>
                ))}
              </select>
            </label>
            {sketch.phase === 'free' && <Button onClick={startSketch}>Start timed sketch</Button>}
            {sketch.phase === 'running' && (
              <div className="flex flex-wrap items-center gap-3">
                <span
                  role="timer"
                  aria-label="Sketch time remaining"
                  className="text-2xl font-semibold tabular-nums"
                >
                  {formatClock(sketch.remainingSeconds)}
                </span>
                <Button onClick={() => setSketch(reviewSketch(sketch, performance.now()))}>
                  Finish sketch
                </Button>
              </div>
            )}
            {sketch.phase === 'review' && (
              <p role="status" className="text-sm font-medium">
                {sketch.timedOut ? 'Time is up' : 'Finished'}: {formatClock(sketch.elapsedSeconds)}
              </p>
            )}
          </section>
          <h3 className="font-semibold">{template.title}</h3>
          <p className="text-sm">{template.guidance}</p>
          <figure className="rounded-lg border border-line bg-app-bg p-2">
            <Diagram template={template} kind={kind} labels={labels} />
            <figcaption className="text-xs text-muted">{template.relation}</figcaption>
          </figure>
          <div className="grid gap-2 min-[900px]:grid-cols-2">
            {template.nodes.map((node, i) => (
              <label key={node.field} className="text-sm">
                {node.field}
                <input
                  maxLength={MAX_LABEL}
                  className="mt-1 min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
                  value={labels[i]}
                  readOnly={sketch.phase === 'review'}
                  onChange={(event) =>
                    editLabel(i, event.target.value.slice(0, MAX_LABEL), performance.now())
                  }
                />
              </label>
            ))}
          </div>
          {sketch.phase === 'free' && (
            <Button onClick={() => setLabels(defaults())}>Reset labels</Button>
          )}
          {sketch.phase === 'review' && (
            <section className="space-y-2 border-l-2 border-line pl-3">
              <h3 className="font-semibold">Check your sketch</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>Does each label make one clear point?</li>
                <li>Do the arrows or groupings explain how the points connect?</li>
                <li>Would the diagram answer part of the question without extra explanation?</li>
              </ul>
              <Button
                onClick={() => {
                  setSketch({ phase: 'free' })
                  setLabels(defaults())
                }}
              >
                Start a fresh sketch
              </Button>
            </section>
          )}
        </div>
      )}
    </Card>
  )
}
