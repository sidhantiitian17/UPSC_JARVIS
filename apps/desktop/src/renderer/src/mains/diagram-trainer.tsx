import { useEffect, useId, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import {
  suggestDiagram,
  type DiagramIntent,
  type DiagramTemplateId as TemplateId
} from './diagram-suggestion'

type TemplateNode = { field: string; initial: string; x: number; y: number }
type Template = {
  title: string
  guidance: string
  relation: string
  nodes: TemplateNode[]
  edges: [number, number][]
}
/** One editable scene: template nodes plus learner-added nodes, connections and strokes. */
type SceneNode = { id: string; field: string; label: string; x: number; y: number }
type SceneEdge = { from_node: string; to_node: string }
type SceneStroke = { points: { x: number; y: number }[] }
type Scene = { nodes: SceneNode[]; edges: SceneEdge[]; strokes: SceneStroke[] }
type Saved = components['schemas']['DiagramSketchSaved']

const NODE_WIDTH = 130
const NODE_HEIGHT = 42
const MAX_LABEL = 24
const MAX_NODES = 24
const VIEW_WIDTH = 460
const VIEW_HEIGHT = 210
const SKETCH_LIMITS = [60, 90, 120] as const
type SketchLimit = (typeof SKETCH_LIMITS)[number]
type Sketch =
  | { phase: 'free' }
  | { phase: 'running'; startedAt: number; deadline: number; remainingSeconds: number }
  | { phase: 'review'; elapsedSeconds: number; timedOut: boolean }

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

function templateScene(kind: TemplateId, blank = false): Scene {
  const template = TEMPLATES[kind]
  return {
    nodes: template.nodes.map((node, i) => ({
      id: `t${i}`,
      field: node.field,
      label: blank ? '' : node.initial,
      x: node.x,
      y: node.y
    })),
    edges: template.edges.map(([from, to]) => ({ from_node: `t${from}`, to_node: `t${to}` })),
    strokes: []
  }
}

function Diagram({
  template,
  kind,
  scene,
  drawing,
  onPointer,
  onNudge
}: {
  template: Template
  kind: TemplateId
  scene: Scene
  drawing: boolean
  onPointer: (phase: 'down' | 'move' | 'up', x: number, y: number, nodeId?: string) => void
  onNudge: (nodeId: string, dx: number, dy: number) => void
}): React.JSX.Element {
  const arrow = useId()
  const byId = new Map(scene.nodes.map((node) => [node.id, node]))
  const visible = scene.nodes.map((node) => node.label.trim() || 'Unlabelled')
  const point = (event: React.PointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - rect.left) * VIEW_WIDTH) / (rect.width || VIEW_WIDTH)
    const y = ((event.clientY - rect.top) * VIEW_HEIGHT) / (rect.height || VIEW_HEIGHT)
    return {
      x: Math.min(VIEW_WIDTH, Math.max(0, Math.round(x))),
      y: Math.min(VIEW_HEIGHT, Math.max(0, Math.round(y)))
    }
  }
  return (
    <svg
      role="group"
      aria-label={`${template.title}: ${template.relation} ${scene.nodes.map((node, i) => `${node.field}: ${visible[i]}`).join('; ')}; ${scene.strokes.length} freehand stroke${scene.strokes.length === 1 ? '' : 's'}`}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      className="block w-full max-w-xl text-fg"
      focusable="false"
      style={{ touchAction: 'none' }}
      onPointerDown={(event) => {
        const p = point(event)
        const nodeId = (event.target as Element)
          .closest?.('[data-node-id]')
          ?.getAttribute('data-node-id')
        onPointer('down', p.x, p.y, nodeId ?? undefined)
      }}
      onPointerMove={(event) => {
        const p = point(event)
        onPointer('move', p.x, p.y)
      }}
      onPointerUp={(event) => {
        const p = point(event)
        onPointer('up', p.x, p.y)
      }}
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
        {scene.nodes.map((node) => (
          <clipPath key={node.id} id={`${arrow}-node-${node.id}`}>
            <rect
              x={node.x - NODE_WIDTH / 2 + 7}
              y={node.y - NODE_HEIGHT / 2 + 4}
              width={NODE_WIDTH - 14}
              height={NODE_HEIGHT - 8}
            />
          </clipPath>
        ))}
      </defs>
      {scene.edges.map((edge) => {
        const a = byId.get(edge.from_node)
        const b = byId.get(edge.to_node)
        if (!a || !b) return null
        const horizontal = kind === 'flowchart' && a.y === b.y
        const direction = b.x >= a.x ? 1 : -1
        return (
          <line
            key={`${edge.from_node}-${edge.to_node}`}
            x1={horizontal ? a.x + (direction * NODE_WIDTH) / 2 : a.x}
            y1={a.y}
            x2={horizontal ? b.x - (direction * NODE_WIDTH) / 2 - 2 * direction : b.x}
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
          {scene.nodes
            .filter((node) => node.id.startsWith('t'))
            .map((node) => (
              <g key={node.id}>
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
      {scene.strokes.map((stroke, i) => (
        <polyline
          key={i}
          points={stroke.points.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {scene.nodes.map((node, i) => (
        <g
          key={node.id}
          data-node-id={node.id}
          tabIndex={0}
          role="button"
          aria-label={`Move ${node.field} node with arrow keys`}
          style={{ cursor: drawing ? 'crosshair' : 'move' }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 20 : 5
            const delta: Record<string, [number, number]> = {
              ArrowLeft: [-step, 0],
              ArrowRight: [step, 0],
              ArrowUp: [0, -step],
              ArrowDown: [0, step]
            }
            const move = delta[event.key]
            if (move) {
              event.preventDefault()
              onNudge(node.id, move[0], move[1])
            }
          }}
        >
          <title>{visible[i]}</title>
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
            clipPath={`url(#${arrow}-node-${node.id})`}
            textLength={visible[i].length > 12 ? NODE_WIDTH - 14 : undefined}
            lengthAdjust="spacingAndGlyphs"
          >
            {visible[i]}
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
  const [scene, setScene] = useState<Scene>(() => templateScene('flowchart'))
  const [limit, setLimit] = useState<SketchLimit>(60)
  const [intent, setIntent] = useState<DiagramIntent>('sequence')
  const [sketch, setSketch] = useState<Sketch>({ phase: 'free' })
  const [drawing, setDrawing] = useState(false)
  const [connectFrom, setConnectFrom] = useState('')
  const [connectTo, setConnectTo] = useState('')
  const [savedRevision, setSavedRevision] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const extraCount = useRef(0)
  const pointer = useRef<{ mode: 'stroke' | 'drag'; nodeId?: string } | null>(null)
  const deadline = sketch.phase === 'running' ? sketch.deadline : undefined
  const editable = sketch.phase !== 'review'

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

  /** True when an edit may land; a late edit freezes the timed sketch instead. */
  function mayEdit(now: number): boolean {
    if (sketch.phase === 'review') return false
    if (sketch.phase === 'running' && now >= sketch.deadline) {
      setSketch(reviewSketch(sketch, now))
      return false
    }
    return true
  }

  function reset(nextKind: TemplateId): void {
    setScene(templateScene(nextKind))
    setSavedRevision(null)
    setStatus('')
    setError('')
    setDrawing(false)
    setConnectFrom('')
    setConnectTo('')
    extraCount.current = 0
    pointer.current = null
  }

  function startSketch(): void {
    if (sketch.phase !== 'free') return
    const startedAt = performance.now()
    setScene(templateScene(kind, true))
    setDrawing(false)
    setStatus('')
    setError('')
    setSketch({
      phase: 'running',
      startedAt,
      deadline: startedAt + limit * 1000,
      remainingSeconds: limit
    })
  }

  function editLabel(id: string, value: string, now: number): void {
    if (!mayEdit(now)) return
    setScene((current) => ({
      ...current,
      nodes: current.nodes.map((node) => (node.id === id ? { ...node, label: value } : node))
    }))
  }

  function addNode(): void {
    if (!mayEdit(performance.now()) || scene.nodes.length >= MAX_NODES) return
    extraCount.current += 1
    const n = extraCount.current
    setScene((current) => ({
      ...current,
      nodes: [
        ...current.nodes,
        {
          id: `extra-${n}`,
          field: `Extra node ${n}`,
          label: 'New point',
          x: 90 + ((n - 1) % 3) * 140,
          y: 36 + Math.floor(((n - 1) % 9) / 3) * 69
        }
      ]
    }))
  }

  function removeNode(id: string): void {
    if (!mayEdit(performance.now()) || scene.nodes.length <= 1) return
    setScene((current) => ({
      nodes: current.nodes.filter((node) => node.id !== id),
      edges: current.edges.filter((edge) => edge.from_node !== id && edge.to_node !== id),
      strokes: current.strokes
    }))
  }

  function addConnection(): void {
    if (!mayEdit(performance.now())) return
    const from = connectFrom || scene.nodes[0]?.id
    const to = connectTo || scene.nodes[1]?.id
    if (!from || !to || from === to) return
    setScene((current) =>
      current.edges.some((edge) => edge.from_node === from && edge.to_node === to)
        ? current
        : { ...current, edges: [...current.edges, { from_node: from, to_node: to }] }
    )
  }

  function onPointer(phase: 'down' | 'move' | 'up', x: number, y: number, nodeId?: string): void {
    if (phase === 'down') {
      if (!mayEdit(performance.now())) return
      if (drawing) {
        pointer.current = { mode: 'stroke' }
        setScene((current) =>
          current.strokes.length >= 64
            ? current
            : { ...current, strokes: [...current.strokes, { points: [{ x, y }] }] }
        )
      } else if (nodeId) {
        pointer.current = { mode: 'drag', nodeId }
      }
      return
    }
    if (phase === 'up') {
      pointer.current = null
      return
    }
    const active = pointer.current
    if (!active || !mayEdit(performance.now())) return
    if (active.mode === 'stroke') {
      setScene((current) => {
        const strokes = [...current.strokes]
        const last = strokes[strokes.length - 1]
        if (!last || last.points.length >= 512) return current
        strokes[strokes.length - 1] = { points: [...last.points, { x, y }] }
        return { ...current, strokes }
      })
    } else if (active.nodeId) {
      setScene((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === active.nodeId
            ? {
                ...node,
                x: Math.min(VIEW_WIDTH - 10, Math.max(10, x)),
                y: Math.min(VIEW_HEIGHT - 10, Math.max(10, y))
              }
            : node
        )
      }))
    }
  }

  const path = `/mains/diagram-sketches/${kind}`

  async function saveSketch(): Promise<void> {
    if (sketch.phase !== 'free' || busy) return
    setBusy(true)
    setStatus('')
    setError('')
    try {
      const saved = await api<Saved>('PUT', path, {
        revision: savedRevision,
        scene: {
          nodes: scene.nodes.map(({ id, label, x, y }) => ({ id, label, x, y })),
          edges: scene.edges,
          strokes: scene.strokes
        }
      })
      setSavedRevision(saved.revision)
      setStatus('Sketch saved for this template.')
    } catch {
      setError(
        'Sketch could not be saved. Your sketch stays here; load the saved one if it changed elsewhere.'
      )
    } finally {
      setBusy(false)
    }
  }

  async function loadSketch(): Promise<void> {
    if (sketch.phase !== 'free' || busy) return
    setBusy(true)
    setStatus('')
    setError('')
    try {
      const saved = await api<Saved | null>('GET', path)
      if (!saved) {
        setSavedRevision(null)
        setStatus('No saved sketch for this template yet.')
        return
      }
      setScene({
        nodes: saved.scene.nodes.map((node, i) => ({
          ...node,
          field:
            template.nodes[Number(node.id.replace('t', ''))]?.field ??
            (node.id.startsWith('extra-')
              ? `Extra node ${node.id.replace('extra-', '')}`
              : `Node ${i + 1}`)
        })),
        edges: saved.scene.edges,
        strokes: saved.scene.strokes
      })
      setSavedRevision(saved.revision)
      setStatus('Saved sketch loaded.')
    } catch {
      setError('Saved sketch could not be loaded. Your sketch stays here.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteSketch(): Promise<void> {
    if (sketch.phase !== 'free' || busy || savedRevision === null) return
    setBusy(true)
    setStatus('')
    setError('')
    try {
      await api('DELETE', path, { revision: savedRevision })
      setSavedRevision(null)
      setStatus('Saved sketch deleted.')
    } catch {
      setError('Saved sketch could not be deleted. Load it again and retry.')
    } finally {
      setBusy(false)
    }
  }

  const nodeOptions = scene.nodes.map((node) => (
    <option key={node.id} value={node.id}>
      {node.field}: {node.label.trim() || 'Unlabelled'}
    </option>
  ))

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
          reset('flowchart')
        }}
      >
        Diagram trainer
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </Button>
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-4">
          <p className="text-sm text-muted">
            Practice a mental sketch or make a temporary one here. No answer, score or XP is
            created. The sketch stays on this screen until reset, switching templates or closing,
            unless you explicitly save it for this template. Closing during a timed sketch discards
            the sketch and timer; timed sketches cannot be saved.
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
                reset(next)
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
                reset(next)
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
            <Diagram
              template={template}
              kind={kind}
              scene={scene}
              drawing={drawing}
              onPointer={onPointer}
              onNudge={(nodeId, dx, dy) => {
                if (!mayEdit(performance.now())) return
                setScene((current) => ({
                  ...current,
                  nodes: current.nodes.map((node) =>
                    node.id === nodeId
                      ? {
                          ...node,
                          x: Math.min(VIEW_WIDTH - 10, Math.max(10, node.x + dx)),
                          y: Math.min(VIEW_HEIGHT - 10, Math.max(10, node.y + dy))
                        }
                      : node
                  )
                }))
              }}
            />
            <figcaption className="text-xs text-muted">
              {template.relation} Drag a box to move it, or focus a box and use the arrow keys
              (Shift for bigger steps). Turn on Draw strokes to draw on the diagram; strokes are
              optional decoration.
            </figcaption>
          </figure>
          <section aria-label="Diagram editor" className="flex flex-wrap items-end gap-3">
            <Button onClick={addNode} disabled={!editable || scene.nodes.length >= MAX_NODES}>
              Add node
            </Button>
            <label className="block text-sm font-medium">
              Connect from
              <select
                className="mt-1 block min-h-10 rounded-lg border border-line bg-surface-2 px-3"
                value={connectFrom || scene.nodes[0]?.id || ''}
                disabled={!editable}
                onChange={(event) => setConnectFrom(event.target.value)}
              >
                {nodeOptions}
              </select>
            </label>
            <label className="block text-sm font-medium">
              Connect to
              <select
                className="mt-1 block min-h-10 rounded-lg border border-line bg-surface-2 px-3"
                value={connectTo || scene.nodes[1]?.id || scene.nodes[0]?.id || ''}
                disabled={!editable}
                onChange={(event) => setConnectTo(event.target.value)}
              >
                {nodeOptions}
              </select>
            </label>
            <Button onClick={addConnection} disabled={!editable || scene.nodes.length < 2}>
              Add connection
            </Button>
            <Button
              aria-pressed={drawing}
              disabled={!editable}
              onClick={() => setDrawing(!drawing)}
            >
              Draw strokes
            </Button>
            <Button
              disabled={!editable || scene.strokes.length === 0}
              onClick={() => {
                if (mayEdit(performance.now())) setScene((current) => ({ ...current, strokes: [] }))
              }}
            >
              Clear strokes
            </Button>
          </section>
          <div className="grid gap-2 min-[900px]:grid-cols-2">
            {scene.nodes.map((node) => (
              <div key={node.id} className="flex items-end gap-2">
                <label className="flex-1 text-sm">
                  {node.field}
                  <input
                    maxLength={MAX_LABEL}
                    className="mt-1 min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
                    value={node.label}
                    readOnly={sketch.phase === 'review'}
                    onChange={(event) =>
                      editLabel(node.id, event.target.value.slice(0, MAX_LABEL), performance.now())
                    }
                  />
                </label>
                <Button
                  aria-label={`Remove node ${node.field}`}
                  disabled={!editable || scene.nodes.length <= 1}
                  onClick={() => removeNode(node.id)}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
          {sketch.phase === 'free' && (
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setScene(templateScene(kind))}>Reset labels</Button>
              <Button onClick={() => void saveSketch()} disabled={busy}>
                Save sketch
              </Button>
              <Button onClick={() => void loadSketch()} disabled={busy}>
                Load saved sketch
              </Button>
              <Button onClick={() => void deleteSketch()} disabled={busy || savedRevision === null}>
                Delete saved sketch
              </Button>
            </div>
          )}
          {sketch.phase !== 'free' && (
            <div className="flex flex-wrap gap-3">
              <Button disabled>Save sketch</Button>
            </div>
          )}
          {status && (
            <p role="status" className="text-sm font-medium">
              {status}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm font-medium">
              {error}
            </p>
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
                  setScene(templateScene(kind))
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
