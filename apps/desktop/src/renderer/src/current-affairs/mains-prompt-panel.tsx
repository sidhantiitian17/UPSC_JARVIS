import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import type { Headline } from './edition-confirmation'

type Target = components['schemas']['RelatedTarget']
type Passage = components['schemas']['ComparedPassage']
type StaticPassage = components['schemas']['SourceEvidence']
type Question = components['schemas']['MainsQuestionOut']
type Input = {
  source_id: string
  url: string
  node_id: string
  ca_chunk_id: number
  directive: 'Discuss' | 'Analyse'
  marks: 10 | 15
}
type Preview = Input & {
  status: 'offline-ca-static-practice-template'
  headline: Headline
  node_title: string
  prompt: string
  static_source: StaticPassage
  ca_source: Passage
  target_words: number
  duration_seconds: number
  review_digest: string
  preview_token: string
}
const PATH = '/current-affairs/mains-prompt'
const hex = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const positive = (x: unknown): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x > 0
const nodeId = (x: string): boolean => /^[a-z0-9][a-z0-9._-]{0,79}$/.test(x)
const chunkId = (x: string): boolean => /^[1-9][0-9]*$/.test(x) && positive(Number(x))
function exactPassage(p: Passage): boolean {
  return (
    !!p &&
    positive(p.document_id) &&
    positive(p.chunk_id) &&
    positive(p.page) &&
    hex(p.book_sha256) &&
    hex(p.source_digest) &&
    Number.isSafeInteger(p.ordinal) &&
    p.ordinal >= 0 &&
    Number.isSafeInteger(p.char_start) &&
    p.char_start >= 0 &&
    Number.isSafeInteger(p.char_end) &&
    p.char_end > p.char_start &&
    typeof p.quote === 'string' &&
    !!p.quote.trim() &&
    Array.from(p.quote).length <= 900 &&
    Array.from(p.quote).length === p.char_end - p.char_start
  )
}
function validPreview(p: Preview, input: Input, node: Target, chunk: Target): boolean {
  return (
    !!p &&
    p.status === 'offline-ca-static-practice-template' &&
    (Object.keys(input) as (keyof Input)[]).every((key) => p[key] === input[key]) &&
    p.headline?.source_id === input.source_id &&
    p.headline?.url === input.url &&
    (p.headline.provenance === 'owner_supplied_snapshot' ||
      p.headline.provenance === 'publisher_feed') &&
    typeof p.headline.title === 'string' &&
    !!p.headline.title.trim() &&
    p.node_title === node.title &&
    typeof p.prompt === 'string' &&
    p.prompt.startsWith(input.directive + ' ') &&
    p.prompt.length <= 2000 &&
    p.target_words === (input.marks === 10 ? 150 : 250) &&
    p.duration_seconds === (input.marks === 10 ? 420 : 660) &&
    hex(p.review_digest) &&
    hex(p.preview_token) &&
    exactPassage(p.static_source) &&
    exactPassage(p.ca_source) &&
    hex(p.static_source.node_revision) &&
    hex(p.static_source.mapping_revision) &&
    p.ca_source.chunk_id === input.ca_chunk_id &&
    p.ca_source.document_id === chunk.document_id &&
    p.ca_source.page === chunk.page &&
    p.ca_source.document_id !== p.static_source.document_id &&
    p.ca_source.book_sha256 !== p.static_source.book_sha256 &&
    p.ca_source.quote !== p.static_source.quote
  )
}
function Citation({ title, passage }: { title: string; passage: Passage }): React.JSX.Element {
  return (
    <div className="rounded border border-line p-2 space-y-1">
      <h4 className="font-medium text-sm">{title}</h4>
      <p className="text-xs text-muted">
        PDF {passage.document_id} · Page {passage.page} · Passage {passage.chunk_id} · Characters{' '}
        {passage.char_start}–{passage.char_end}
      </p>
      <p className="text-xs text-muted break-all">Edition SHA-256: {passage.book_sha256}</p>
      <blockquote className="text-sm whitespace-pre-wrap break-words">{passage.quote}</blockquote>
    </div>
  )
}

export function CaMainsPromptPanel({
  sourceId,
  url,
  saved
}: {
  sourceId: string
  url: string
  saved: Target[]
}): React.JSX.Element {
  const nodes = saved.filter((t) => t.kind === 'node' && nodeId(t.target_id))
  const chunks = saved.filter((t) => t.kind === 'chunk' && chunkId(t.target_id))
  const [open, setOpen] = useState(false)
  const [node, setNode] = useState('')
  const [chunk, setChunk] = useState('')
  const [directive, setDirective] = useState<Input['directive']>('Discuss')
  const [marks, setMarks] = useState<Input['marks']>(10)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)
  const operation = useRef(false)
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )
  function clear(): void {
    setPreview(null)
    setApproved(false)
    setMessage('')
    setSuccess(false)
  }
  function close(): void {
    sequence.current += 1
    clear()
    setNode('')
    setChunk('')
    setOpen(false)
  }
  function input(): Input | null {
    return nodes.some((t) => t.target_id === node) && chunks.some((t) => t.target_id === chunk)
      ? { source_id: sourceId, url, node_id: node, ca_chunk_id: Number(chunk), directive, marks }
      : null
  }
  async function run(action: 'preview' | 'save'): Promise<void> {
    const selected = input()
    if (!selected || operation.current || (action === 'save' && (!approved || !preview))) return
    const exact = preview
    clear()
    operation.current = true
    const seq = ++sequence.current
    setBusy(true)
    try {
      if (action === 'preview') {
        const result = await api<Preview>('POST', PATH + '/preview', selected)
        if (seq !== sequence.current) return
        if (
          !validPreview(
            result,
            selected,
            nodes.find((t) => t.target_id === node)!,
            chunks.find((t) => t.target_id === chunk)!
          )
        )
          throw Error('invalid receipt')
        setPreview(result)
      } else if (exact) {
        const result = await api<Question>('POST', PATH + '/save', {
          ...selected,
          review_digest: exact.review_digest,
          preview_token: exact.preview_token,
          confirmed: true,
          allow_private_use: true
        })
        if (seq !== sequence.current) return
        if (
          !result ||
          !positive(result.id) ||
          result.prompt !== exact.prompt ||
          result.topic !== node ||
          result.marks !== marks ||
          result.provenance !== 'manual-authored' ||
          !result.attribution?.includes(exact.review_digest)
        )
          throw Error('invalid save')
        setSuccess(true)
        setMessage('Saved a private manual practice question in your Mains question bank.')
      }
    } catch (error) {
      if (seq === sequence.current)
        setMessage(
          error instanceof ApiError && error.status === 409
            ? 'Source or link not current. Reconfirm the headline edition and both local passages, then preview again.'
            : 'Could not verify this request. No success claimed; refresh before retrying.'
        )
    } finally {
      operation.current = false
      if (seq === sequence.current) setBusy(false)
    }
  }
  return (
    <section
      className="rounded border border-line p-3 space-y-3"
      aria-label="Current affairs Mains practice"
    >
      {!open ? (
        <Button
          variant="secondary"
          onClick={() => {
            setBusy(false)
            setOpen(true)
          }}
        >
          Build linked Mains practice prompt
        </Button>
      ) : (
        <>
          <p className="text-sm text-muted">
            Choose a currently reconfirmed headline microtheme and a distinct saved local CA
            passage. Review both exact PDF excerpts. Headline metadata is context, not verified
            fact; this is an offline template, not an official question or automatic grading.
          </p>
          <label className="block text-sm">
            Static microtheme
            <select
              aria-label="Static microtheme"
              className="block w-full bg-app-bg border border-line rounded p-2"
              value={node}
              disabled={busy}
              onChange={(e) => {
                clear()
                setNode(e.target.value)
              }}
            >
              <option value="">Choose saved link</option>
              {nodes.map((t) => (
                <option key={t.target_id} value={t.target_id}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Current affairs passage
            <select
              aria-label="Current affairs passage"
              className="block w-full bg-app-bg border border-line rounded p-2"
              value={chunk}
              disabled={busy}
              onChange={(e) => {
                clear()
                setChunk(e.target.value)
              }}
            >
              <option value="">Choose saved PDF passage</option>
              {chunks.map((t) => (
                <option key={t.target_id} value={t.target_id}>
                  {t.title} · Page {t.page}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Practice directive
            <select
              aria-label="Practice directive"
              className="block w-full bg-app-bg border border-line rounded p-2"
              value={directive}
              disabled={busy}
              onChange={(e) => {
                clear()
                setDirective(e.target.value === 'Analyse' ? 'Analyse' : 'Discuss')
              }}
            >
              <option>Discuss</option>
              <option>Analyse</option>
            </select>
          </label>
          <label className="block text-sm">
            Practice marks
            <select
              aria-label="Practice marks"
              className="block w-full bg-app-bg border border-line rounded p-2"
              value={marks}
              disabled={busy}
              onChange={(e) => {
                clear()
                setMarks(e.target.value === '15' ? 15 : 10)
              }}
            >
              <option value={10}>10</option>
              <option value={15}>15</option>
            </select>
          </label>
          <Button disabled={!input() || busy} onClick={() => void run('preview')}>
            Preview linked practice question
          </Button>
          {preview && (
            <div className="space-y-2">
              <p className="text-xs text-muted">
                Headline context (not verified fact): {preview.headline.title}
              </p>
              <p className="font-medium break-words">{preview.prompt}</p>
              <p className="text-xs text-muted">
                {preview.marks} marks · {preview.target_words} words ·{' '}
                {preview.duration_seconds / 60} minutes
              </p>
              <Citation title="Exact static microtheme passage" passage={preview.static_source} />
              <Citation title="Exact current-affairs passage" passage={preview.ca_source} />
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                  disabled={busy}
                />
                I reviewed the exact prompt and both local passages and may use them privately.
              </label>
              <Button disabled={!approved || busy} onClick={() => void run('save')}>
                Save private Mains practice question
              </Button>
            </div>
          )}
          {message && (
            <p role={success ? 'status' : 'alert'} className="text-sm">
              {message}
            </p>
          )}
          <Button variant="ghost" disabled={busy} onClick={close}>
            Close linked practice prompt
          </Button>
        </>
      )}
    </section>
  )
}
