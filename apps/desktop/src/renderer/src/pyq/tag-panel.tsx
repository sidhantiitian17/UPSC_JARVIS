import { useEffect, useState } from 'react'
import {
  ApiError,
  addPyqTag,
  decidePyqTag,
  getSyllabusTree,
  suggestPyqTags,
  type PyqQuestion,
  type PyqTag,
  type SyllabusNode
} from '../api/client'
import { Button } from '../components/ui/button'
import { usePyqPracticeText } from '../i18n/screens/pyq-practice'

const leaves = (nodes: SyllabusNode[]): SyllabusNode[] =>
  nodes.flatMap((n) => (n.children.length ? leaves(n.children) : [n]))

const SOURCE_KEYS = ['llm', 'keyword', 'owner'] as const

type TagMessage = { error: 'tagError' } | { detail: string }
function messageOf(e: unknown): TagMessage | null {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d ? { detail: d } : null
  }
  return { error: 'tagError' }
}

/** Syllabus tags for one PYQ. A suggestion counts only after the owner accepts it. */
export function TagPanel({ q }: { q: PyqQuestion }): React.JSX.Element {
  const text = usePyqPracticeText()
  const sourceLabel = (source: string): string => {
    const key = SOURCE_KEYS.find((key) => key === source)
    return key ? text(key) : source
  }
  const [tags, setTags] = useState<PyqTag[]>(q.tags ?? [])
  const [nodes, setNodes] = useState<SyllabusNode[]>([])
  const [pick, setPick] = useState('')
  const [error, setError] = useState<TagMessage | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    getSyllabusTree()
      .then((t) => alive && setNodes(leaves(t)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const run = async (fn: () => Promise<PyqTag[]>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setTags(await fn())
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label={text('tags')} className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <h3 className="text-sm font-semibold">{text('tags')}</h3>
        <Button
          disabled={busy || !q.stem.trim()}
          onClick={() => void run(() => suggestPyqTags(q.id))}
        >
          {text('suggest')}
        </Button>
      </div>
      {error && (
        <div role="alert" className="rounded-lg border border-danger p-2 text-sm text-danger">
          {'detail' in error ? error.detail : text(error.error)}
        </div>
      )}
      <ul aria-label={text('tags')} className="flex flex-col gap-1">
        {tags.map((t) => (
          <li key={t.node_id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{t.title}</span>
            <span className="rounded border border-line px-1.5 text-xs">
              {text(
                t.status === 'suggested'
                  ? 'suggested'
                  : t.status === 'accepted'
                    ? 'accepted'
                    : 'rejected'
              )}
            </span>
            <span className="text-xs text-muted">{sourceLabel(t.source)}</span>
            {t.status !== 'accepted' && (
              <Button
                aria-label={text('acceptTitle', { title: t.title })}
                disabled={busy}
                onClick={() => void run(() => decidePyqTag(q.id, t.node_id, 'accept'))}
              >
                {text('accept')}
              </Button>
            )}
            {t.status !== 'rejected' && (
              <Button
                aria-label={text('rejectTitle', { title: t.title })}
                disabled={busy}
                onClick={() => void run(() => decidePyqTag(q.id, t.node_id, 'reject'))}
              >
                {text('reject')}
              </Button>
            )}
          </li>
        ))}
        {tags.length === 0 && <li className="text-sm text-muted">{text('noTags')}</li>}
      </ul>
      <div className="flex items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          {text('addNode')}
          <select
            aria-label={text('addNode')}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            className="min-h-10 max-w-sm rounded-lg border border-line bg-app-bg px-2"
          >
            <option value="">{text('chooseNode')}</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title.length > 70 ? `${n.title.slice(0, 70)}…` : n.title}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={!pick || busy}
          onClick={() => void run(() => addPyqTag(q.id, pick)).then(() => setPick(''))}
        >
          {text('addTag')}
        </Button>
      </div>
    </section>
  )
}
