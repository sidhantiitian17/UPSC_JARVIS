import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import { ownerError, saveOptionalVersion, type OptionalStatus } from '../api/syllabus-owner'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Node = {
  id: string
  parent_id: string | null
  title: string
  kind: 'paper' | 'subject' | 'topic' | 'microtheme'
  paper: 'CUSTOM-OPT1' | 'CUSTOM-OPT2'
  source: 'owner'
  reviewed: false
}
type Impact = {
  active_nodes: number
  active_node_links: number
  stored_source_reference_records: number
  stored_ca_approval_records: number
  stored_topic_schedule_collections: number
  stored_ca_practice_bindings: number
}
type Preview = {
  status: 'preview-only'
  current_generation: string
  current_roster_digest: string
  overlay_digest: string
  added: Node[]
  added_count: number
  removed_count: number
  unchanged_count: number
  impact: Impact
  canonical_artifact: string
}
const MAX = 64 * 1024
const ID = /^custom-opt\.paper[12](?:\.[a-z0-9][a-z0-9_-]*)*$/
const hex = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const fields: (keyof Impact)[] = [
  'active_nodes',
  'active_node_links',
  'stored_source_reference_records',
  'stored_ca_approval_records',
  'stored_topic_schedule_collections',
  'stored_ca_practice_bindings'
]
const encoder = new TextEncoder()
function valid(p: Preview): boolean {
  if (
    !p ||
    p.status !== 'preview-only' ||
    !hex(p.current_generation) ||
    !hex(p.current_roster_digest) ||
    !hex(p.overlay_digest) ||
    !count(p.unchanged_count) ||
    !count(p.removed_count) ||
    !Array.isArray(p.added) ||
    p.added.length < 2 ||
    p.added.length > 128 ||
    p.added_count !== p.added.length ||
    !p.impact ||
    !fields.every((key) => count(p.impact[key])) ||
    p.unchanged_count + p.removed_count > p.impact.active_nodes ||
    typeof p.canonical_artifact !== 'string' ||
    encoder.encode(p.canonical_artifact).length > MAX
  )
    return false
  const seen = new Map<string, Node>()
  for (const node of p.added) {
    if (
      !node ||
      typeof node.id !== 'string' ||
      !ID.test(node.id) ||
      node.id.length > 80 ||
      seen.has(node.id) ||
      typeof node.title !== 'string' ||
      !node.title.trim() ||
      node.title.length > 600 ||
      node.source !== 'owner' ||
      node.reviewed !== false ||
      !['paper', 'subject', 'topic', 'microtheme'].includes(node.kind) ||
      !['CUSTOM-OPT1', 'CUSTOM-OPT2'].includes(node.paper)
    )
      return false
    if (node.parent_id === null) {
      if (
        node.kind !== 'paper' ||
        node.id !== (node.paper === 'CUSTOM-OPT1' ? 'custom-opt.paper1' : 'custom-opt.paper2')
      )
        return false
    } else {
      const parent = seen.get(node.parent_id)
      if (
        !parent ||
        node.paper !== parent.paper ||
        !node.id.startsWith(parent.id + '.') ||
        node.id.slice(parent.id.length + 1).includes('.') ||
        ['paper', 'subject', 'topic', 'microtheme'].indexOf(node.kind) !==
          ['paper', 'subject', 'topic', 'microtheme'].indexOf(parent.kind) + 1
      )
        return false
    }
    seen.set(node.id, node)
  }
  if (!seen.has('custom-opt.paper1') || !seen.has('custom-opt.paper2')) return false
  // The copyable artifact must match the displayed ordered proposed tree.
  try {
    const raw = JSON.parse(p.canonical_artifact) as { version: number; nodes: unknown[] }
    if (!raw || raw.version !== 1 || !Array.isArray(raw.nodes) || raw.nodes.length !== 2)
      return false
    const flat: Node[] = []
    function walk(value: unknown, parent: Node | null, depth: number): boolean {
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        depth > 3 ||
        flat.length >= 128
      )
        return false
      const n = value as Record<string, unknown>
      if (
        Object.keys(n).some(
          (k) => !['id', 'title', 'kind', 'paper', 'source', 'reviewed', 'children'].includes(k)
        )
      )
        return false
      const actual: Node = {
        id: n.id as string,
        title: n.title as string,
        kind: n.kind as Node['kind'],
        paper: (parent?.paper ?? n.paper) as Node['paper'],
        source: n.source as 'owner',
        reviewed: n.reviewed as false,
        parent_id: parent?.id ?? null
      }
      if (parent && n.paper !== undefined) return false
      flat.push(actual)
      return (
        n.children === undefined ||
        (Array.isArray(n.children) && n.children.every((child) => walk(child, actual, depth + 1)))
      )
    }
    if (!raw.nodes.every((n) => walk(n, null, 0)) || flat.length !== p.added.length) return false
    return flat.every((n, i) =>
      (['id', 'parent_id', 'title', 'kind', 'paper', 'source', 'reviewed'] as const).every(
        (k) => n[k] === p.added[i][k]
      )
    )
  } catch {
    return false
  }
}
export function CustomOptionalPreview({
  disabled = false,
  onSaved
}: {
  disabled?: boolean
  onSaved?: (status: OptionalStatus) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<'yaml' | 'json'>('yaml')
  const [input, setInput] = useState('')
  const [result, setResult] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const seq = useRef(0)
  const active = useRef(false)
  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )
  function clear(): void {
    seq.current += 1
    setResult(null)
    setSaved(false)
    setError('')
    setBusy(false)
  }
  async function choose(file: File | undefined): Promise<void> {
    clear()
    setInput('')
    if (!file || file.size > MAX || !/\.(json|ya?ml)$/i.test(file.name)) {
      if (file) setError('Choose a UTF-8 JSON or YAML file of at most 64 KiB.')
      return
    }
    const id = ++seq.current
    setBusy(true)
    try {
      const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (id !== seq.current) return
      setFormat(/\.json$/i.test(file.name) ? 'json' : 'yaml')
      setInput(content)
    } catch {
      if (id === seq.current) setError('The selected file is not valid UTF-8.')
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }
  async function preview(): Promise<void> {
    if (active.current || busy || disabled || !input.trim() || encoder.encode(input).length > MAX)
      return
    clear()
    active.current = true
    const id = ++seq.current
    setBusy(true)
    try {
      const next = await api<Preview>('POST', '/syllabus/custom-optional/preview', {
        format,
        text: input
      })
      if (id !== seq.current) return
      if (!valid(next)) throw Error('receipt mismatch')
      setResult(next)
    } catch (e) {
      if (id === seq.current)
        setError(
          e instanceof ApiError && e.status === 409
            ? 'The current loaded roster is unavailable or the custom namespace is already occupied. Nothing was changed.'
            : 'Invalid or unsupported optional syllabus document. Nothing was changed.'
        )
    } finally {
      active.current = false
      if (id === seq.current) setBusy(false)
    }
  }
  async function save(): Promise<void> {
    if (active.current || busy || disabled || !result) return
    active.current = true
    const id = ++seq.current
    setBusy(true)
    setError('')
    try {
      const status = await saveOptionalVersion(format, input, result.overlay_digest)
      if (id !== seq.current) return
      setSaved(true)
      onSaved?.(status)
    } catch (e) {
      if (id === seq.current) setError(ownerError(e))
    } finally {
      active.current = false
      if (id === seq.current) setBusy(false)
    }
  }
  if (!open)
    return (
      <Card>
        <Button variant="secondary" disabled={disabled} onClick={() => setOpen(true)}>
          Validate custom optional syllabus
        </Button>
        <p className="text-xs text-muted mt-2">Check it, save it, then choose when to use it</p>
      </Card>
    )
  return (
    <Card>
      <h2 className="text-lg font-semibold">Custom optional syllabus preview</h2>
      <p className="text-sm text-muted my-2">
        Review a private owner-authored two-paper JSON or YAML tree. A preview writes nothing, and
        saving a version does not use it yet. Nothing here is independently verified. All proposed
        nodes remain unreviewed. Use reserved custom-opt.paper1 / custom-opt.paper2 IDs and paper
        codes CUSTOM-OPT1 / CUSTOM-OPT2. Add subjects, topics and optional microthemes; existing
        syllabus identities cannot be reused.
      </p>
      <div className="space-y-3">
        <label className="block text-sm">
          Choose local optional syllabus file
          <input
            aria-label="Choose local optional syllabus file"
            type="file"
            accept=".json,.yaml,.yml"
            disabled={busy || disabled}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              void choose(file)
            }}
            className="block mt-1 w-full min-w-0 text-sm"
          />
        </label>
        <label className="block text-sm">
          Document format
          <select
            aria-label="Document format"
            value={format}
            disabled={busy || disabled}
            onChange={(e) => {
              clear()
              setFormat(e.target.value === 'json' ? 'json' : 'yaml')
            }}
            className="block w-full bg-surface-2 border border-line rounded p-2"
          >
            <option value="yaml">YAML</option>
            <option value="json">JSON</option>
          </select>
        </label>
        <label className="block text-sm">
          Optional syllabus document text
          <textarea
            aria-label="Optional syllabus document text"
            value={input}
            rows={8}
            maxLength={MAX}
            disabled={busy || disabled}
            onChange={(e) => {
              clear()
              setInput(e.target.value)
            }}
            className="block w-full bg-surface-2 border border-line rounded p-2 font-mono text-sm"
          />
        </label>
        <Button
          disabled={busy || disabled || !input.trim() || encoder.encode(input).length > MAX}
          onClick={() => void preview()}
        >
          Preview validated optional overlay
        </Button>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {result && (
          <div className="space-y-2 border border-line rounded p-3">
            <p role="status" className="font-medium">
              Preview only: {result.added_count} proposed items · {result.removed_count} current
              optional items dropped · {result.unchanged_count} active nodes unchanged
            </p>
            <p className="text-xs break-all text-muted">
              Current roster SHA-256: {result.current_roster_digest}
            </p>
            <p className="text-xs break-all text-muted">Overlay SHA-256: {result.overlay_digest}</p>
            <p className="text-sm text-muted">
              Using this version later changes the active syllabus. The following existing records
              may require review or reconfirmation; none were modified:
            </p>
            <ul className="text-sm">
              <li>{result.impact.active_node_links} active node links</li>
              <li>
                {result.impact.stored_source_reference_records} stored syllabus reference records
              </li>
              <li>{result.impact.stored_ca_approval_records} stored CA approvals</li>
              <li>
                {result.impact.stored_topic_schedule_collections} stored topic schedule collections
              </li>
              <li>{result.impact.stored_ca_practice_bindings} stored CA practice bindings</li>
            </ul>
            <ul className="max-h-48 overflow-y-auto space-y-1 text-sm">
              {result.added.map((n) => (
                <li key={n.id} className="break-words">
                  <span className="text-xs text-muted">
                    {n.kind} · {n.id} ·{' '}
                  </span>
                  {n.title} · unreviewed
                </li>
              ))}
            </ul>
            <label className="block text-sm">
              Copyable canonical JSON preview (not applied)
              <textarea
                aria-label="Copyable canonical JSON preview (not applied)"
                readOnly
                rows={8}
                className="block w-full bg-surface-2 border border-line rounded p-2 font-mono text-xs"
                value={result.canonical_artifact}
              />
            </label>
            <Button disabled={busy || disabled || saved} onClick={() => void save()}>
              Save this version
            </Button>
            <p role="status" className="text-xs text-muted">
              {saved
                ? 'Saved, not in use yet. Choose it under “Saved optional subjects”.'
                : 'Saving keeps this version on this computer. It does not change the syllabus.'}
            </p>
          </div>
        )}
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            clear()
            setInput('')
            setOpen(false)
          }}
        >
          Close optional preview
        </Button>
      </div>
    </Card>
  )
}
