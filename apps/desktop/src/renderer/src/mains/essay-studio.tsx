import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import type { CheckedPassage } from '../reader/checked-source'

const fields = ['thesis', 'perspectives', 'counterargument', 'outline', 'conclusion'] as const
type Field = (typeof fields)[number]
const labels: Record<Field, string> = {
  thesis: 'Thesis',
  perspectives: 'Dimensions and perspectives',
  counterargument: 'Counterargument',
  outline: 'Argument order and transitions',
  conclusion: 'Conclusion'
}
const cues: Record<Field, string> = {
  thesis: 'What is your answer to the topic?',
  perspectives: 'Which different angles matter? Put each on its own line.',
  counterargument: 'What is the strongest objection, and how would you respond?',
  outline: 'Order your arguments, evidence and transitions, one step per line.',
  conclusion: 'What reasoned synthesis follows from your argument?'
}
type Opinion = {
  id: string
  revision: string
  issue: string
  source_status: 'none' | 'pending-check'
}
type Result = {
  present_fields: Field[]
  missing_fields: Field[]
  distinct_perspective_lines: number
  distinct_outline_lines: number
  repeated_pairs: [Field, Field][]
  source: {
    status: 'none' | 'pending-check' | 'verified-local-edition'
    passage: CheckedPassage | null
  }
  preview_only: true
}
const sha = /^[a-f0-9]{64}$/
const integer = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max
function validOpinion(item: Opinion): boolean {
  return (
    !!item &&
    /^[a-f0-9]{32}$/.test(item.id) &&
    sha.test(item.revision) &&
    typeof item.issue === 'string' &&
    !!item.issue.trim() &&
    item.issue.length <= 200 &&
    (item.source_status === 'none' || item.source_status === 'pending-check')
  )
}
function validResult(value: Result, source: Opinion | null): boolean {
  if (
    !value ||
    value.preview_only !== true ||
    !value.source ||
    !Array.isArray(value.present_fields) ||
    !Array.isArray(value.missing_fields) ||
    !Array.isArray(value.repeated_pairs)
  )
    return false
  const all = [...value.present_fields, ...value.missing_fields]
  if (
    all.length !== fields.length ||
    new Set(all).size !== fields.length ||
    !fields.every((field) => all.includes(field)) ||
    !integer(value.distinct_perspective_lines, 1200) ||
    !integer(value.distinct_outline_lines, 1200) ||
    !value.repeated_pairs.every(
      (pair) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        pair[0] !== pair[1] &&
        pair.every((field) => value.present_fields.includes(field))
    )
  )
    return false
  const p = value.source.passage
  if (!source) return value.source.status === 'none' && p === null
  if (value.source.status === 'none' || value.source.status === 'pending-check') return p === null
  return (
    value.source.status === 'verified-local-edition' &&
    !!p &&
    integer(p.document_id, Number.MAX_SAFE_INTEGER) &&
    p.document_id > 0 &&
    integer(p.chunk_id, Number.MAX_SAFE_INTEGER) &&
    p.chunk_id > 0 &&
    integer(p.page, Number.MAX_SAFE_INTEGER) &&
    p.page > 0 &&
    sha.test(p.book_sha256) &&
    sha.test(p.source_digest) &&
    typeof p.quote === 'string' &&
    !!p.quote.trim() &&
    Array.from(p.quote).length <= 900
  )
}

export type EssayText = { draft: string; rewrite: string }

export function EssayStudio({
  prompt,
  notes,
  text,
  onTextChange,
  disabled
}: {
  prompt: string
  notes: Record<string, string>
  text: EssayText
  onTextChange: (text: EssayText) => void
  disabled: boolean
}): React.JSX.Element {
  const [opinions, setOpinions] = useState<Opinion[]>([])
  const [selection, setSelection] = useState('')
  const [result, setResult] = useState<{ key: string; data: Result } | null>(null)
  const [busy, setBusy] = useState(false)
  const { draft, rewrite } = text
  const [flow, setFlow] = useState<{
    stages: { stage: string; status: string; detail: string }[]
    next_step: string
  } | null>(null)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  const source = opinions.find((o) => o.id === selection) ?? null
  const input = {
    prompt,
    notes: Object.fromEntries(fields.map((field) => [field, notes[field] ?? ''])),
    source: source ? { opinion_id: source.id, revision: source.revision } : null,
    confirmed: true
  }
  const key = JSON.stringify(input)
  const current = result?.key === key ? result.data : null
  const run = async (action: (alive: () => boolean) => Promise<void>): Promise<void> => {
    if (disabled || lock.current) return
    lock.current = true
    const id = ++sequence.current
    const alive = (): boolean => sequence.current === id
    setResult(null)
    setMessage('')
    setBusy(true)
    try {
      await action(alive)
    } catch {
      if (alive())
        setMessage('Could not check the local essay preview. Refresh source choices or retry.')
    } finally {
      lock.current = false
      if (alive()) setBusy(false)
    }
  }
  return (
    <section className="space-y-3 rounded border border-line p-3" aria-label="Essay Studio">
      <h3 className="font-semibold">Essay Studio · brainstorm map</h3>
      <p className="text-sm text-muted">
        Use your own outline above. This map mirrors your writing, not model-generated arguments.
        For feedback on a whole essay, use “Check a written essay” at the end of this page.
      </p>
      <ol className="grid gap-2 sm:grid-cols-2" aria-label="Essay argument map">
        {fields.map((field, i) => (
          <li key={field} className="rounded border border-line p-2">
            <p className="font-medium text-sm">
              {i + 1}. {labels[field]}
            </p>
            <p className="text-xs text-muted">{cues[field]}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {notes[field]?.trim() || 'Not drafted'}
            </p>
          </li>
        ))}
      </ol>
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-medium">
          Optional local source from Opinion Bank
        </summary>
        <p className="text-xs text-muted">
          Choose a saved opinion with an attached local passage; the preview checks its current
          exact source. It does not establish that the passage supports your essay.
        </p>
        <Button
          type="button"
          disabled={busy || disabled}
          onClick={() =>
            void run(async (alive) => {
              const records = await api<Opinion[]>('GET', '/opinions')
              if (
                !Array.isArray(records) ||
                records.length > 128 ||
                !records.every(validOpinion) ||
                new Set(records.map((record) => record.id)).size !== records.length
              )
                throw Error('invalid source list')
              if (alive()) {
                setOpinions(records.filter((record) => record.source_status === 'pending-check'))
                setSelection('')
              }
            })
          }
        >
          Load attached local opinion sources
        </Button>
        {opinions.length > 0 && (
          <label className="block text-sm">
            Selected local opinion source
            <select
              className="mt-1 w-full rounded border border-line bg-surface p-2"
              value={selection}
              disabled={busy || disabled}
              onChange={(event) => {
                setSelection(event.target.value)
                setResult(null)
              }}
            >
              <option value="">No source selected</option>
              {opinions.map((record) => (
                <option key={record.id} value={record.id}>
                  {record.issue}
                </option>
              ))}
            </select>
          </label>
        )}
      </details>
      <Button
        type="button"
        disabled={busy || disabled || !prompt.trim()}
        onClick={() =>
          void run(async (alive) => {
            const data = await api<Result>('POST', '/mains/essay/preview', input)
            if (!validResult(data, source)) throw Error('invalid essay receipt')
            if (alive()) setResult({ key, data })
          })
        }
      >
        Check essay structure{source ? ' and selected source' : ''}
      </Button>
      <div className="space-y-2">
        <label className="block text-sm">
          Essay draft (paragraphs separated by a blank line)
          <textarea
            aria-label="Essay draft"
            className="mt-1 w-full rounded border border-line bg-surface-2 px-3 py-2"
            rows={5}
            maxLength={16000}
            value={draft}
            disabled={disabled || busy || !prompt.trim()}
            onChange={(e) => {
              onTextChange({ ...text, draft: e.target.value })
              setFlow(null)
            }}
          />
        </label>
        <label className="block text-sm">
          Rewrite after checking
          <textarea
            aria-label="Essay rewrite"
            className="mt-1 w-full rounded border border-line bg-surface-2 px-3 py-2"
            rows={5}
            maxLength={16000}
            value={rewrite}
            disabled={disabled || busy || !prompt.trim()}
            onChange={(e) => {
              onTextChange({ ...text, rewrite: e.target.value })
              setFlow(null)
            }}
          />
        </label>
        <Button
          disabled={disabled || busy || !prompt.trim()}
          onClick={() =>
            void run(async (alive) => {
              const data = await api<typeof flow>('POST', '/mains/essay/flow', {
                ...input,
                source: null,
                draft,
                rewrite
              })
              if (alive()) setFlow(data)
            })
          }
        >
          Check brainstorm → outline → draft → check → rewrite flow
        </Button>
        {(draft || rewrite) && (
          <div className="space-y-1">
            <p className="text-xs text-muted">
              Your draft and rewrite stay as you edit notes. They are not saved here. Clear them
              before changing the question or leaving this outline.
            </p>
            <Button
              type="button"
              disabled={disabled || busy}
              onClick={() => {
                onTextChange({ draft: '', rewrite: '' })
                setFlow(null)
              }}
            >
              Discard essay draft and rewrite
            </Button>
          </div>
        )}
        {flow && (
          <section aria-label="Essay flow" className="space-y-1 text-sm">
            <ol className="list-decimal space-y-1 pl-5">
              {flow.stages.map((stage) => (
                <li key={stage.stage}>
                  <strong>{stage.stage}</strong>: {stage.status} — {stage.detail}
                </li>
              ))}
            </ol>
            <p>Next step: {flow.next_step}</p>
            <p className="text-muted text-xs">
              Structural flow only, not a grade; draft and rewrite are not saved here.
            </p>
          </section>
        )}
      </div>
      {busy && <p role="status">Checking private local outline…</p>}
      {message && <p role="alert">{message}</p>}
      {current && (
        <section aria-label="Structural self-review" className="space-y-2 text-sm">
          <h4 className="font-medium">Structural self-review · not a grade</h4>
          {current.missing_fields.length > 0 ? (
            <p>
              Still to draft: {current.missing_fields.map((field) => labels[field]).join(', ')}.
            </p>
          ) : (
            <p>All five fields contain text. Review their relevance and coherence yourself.</p>
          )}
          <p>
            {current.distinct_perspective_lines} distinct perspective lines;{' '}
            {current.distinct_outline_lines} distinct outline lines.
          </p>
          {current.distinct_perspective_lines < 2 && (
            <p>Consider more than one relevant perspective.</p>
          )}
          {current.distinct_outline_lines < 2 && (
            <p>Consider making the argument order and transitions explicit.</p>
          )}
          {current.repeated_pairs.map(([a, b]) => (
            <p key={a + b}>
              Repeated text: {labels[a]} and {labels[b]}. Check whether they need different
              reasoning.
            </p>
          ))}
          {current.source.status === 'pending-check' && (
            <p>
              Source is pending or changed; no passage shown. Recheck the local source before use.
            </p>
          )}
          {source && current.source.status === 'none' && (
            <p>Selected opinion has no current source.</p>
          )}
          {current.source.passage && (
            <div className="rounded border border-line p-2 space-y-1">
              <p>
                Exact local passage at preview: PDF {current.source.passage.document_id}, page{' '}
                {current.source.passage.page}, paragraph {current.source.passage.chunk_id}.
              </p>
              <code className="block break-all text-xs">
                {current.source.passage.source_digest}
              </code>
              <blockquote className="whitespace-pre-wrap break-words">
                {current.source.passage.quote}
              </blockquote>
              <p className="text-muted text-xs">
                A matching locator is not fact-checking or evidence of relevance. Recheck before
                reuse; this passage is temporary and is never saved into your outline automatically.
              </p>
            </div>
          )}
          <p className="text-muted text-xs">
            No quality, factual accuracy, marks, XP or full-paper readiness is inferred. Save your
            notes using the explicit private outline form.
          </p>
        </section>
      )}
    </section>
  )
}
