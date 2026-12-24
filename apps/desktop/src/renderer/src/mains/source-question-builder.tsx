import { useEffect, useRef, useState } from 'react'
import { api, getSyllabusTree, type SyllabusNode } from '../api/client'
import { Button } from '../components/ui/button'

type Directive = 'Discuss' | 'Analyse' | 'Evaluate'
type Selection = { node_id: string; directive: Directive; marks: 10 | 15 }
type Preview = Selection & {
  status: 'offline-practice-template'
  node_title: string
  target_words: number
  duration_seconds: number
  prompt: string
  review_digest: string
  source: {
    document_id: number
    page: number
    chunk_id: number
    quote: string
    source_digest: string
    book_sha256: string
  }
}
const BASE = '/mains/questions/source-builder'

function reviewed(nodes: SyllabusNode[]): SyllabusNode[] {
  return nodes.flatMap((node) => [
    ...(node.kind === 'microtheme' && node.reviewed ? [node] : []),
    ...reviewed(node.children)
  ])
}

const digest = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
function matches(value: Preview, select: Selection, edited?: string): boolean {
  return (
    value?.status === 'offline-practice-template' &&
    value.node_id === select.node_id &&
    value.directive === select.directive &&
    value.marks === select.marks &&
    value.target_words === (select.marks === 10 ? 150 : 250) &&
    value.duration_seconds === (select.marks === 10 ? 420 : 660) &&
    typeof value.node_title === 'string' &&
    !!value.node_title &&
    typeof value.prompt === 'string' &&
    value.prompt.length > 0 &&
    value.prompt.length <= 2000 &&
    (edited === undefined || value.prompt === edited.trim()) &&
    digest(value.review_digest) &&
    digest(value.source?.source_digest) &&
    digest(value.source?.book_sha256) &&
    Number.isSafeInteger(value.source.document_id) &&
    value.source.document_id > 0 &&
    Number.isSafeInteger(value.source.chunk_id) &&
    value.source.chunk_id > 0 &&
    Number.isSafeInteger(value.source.page) &&
    value.source.page > 0 &&
    typeof value.source.quote === 'string' &&
    !!value.source.quote &&
    value.source.quote.length <= 1800
  )
}

export function SourceQuestionBuilder({
  disabled,
  onSaved
}: {
  disabled: boolean
  onSaved: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [nodes, setNodes] = useState<SyllabusNode[]>([])
  const [selection, setSelection] = useState<Selection>({
    node_id: '',
    directive: 'Discuss',
    marks: 10
  })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [edited, setEdited] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [permission, setPermission] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const live = useRef(0)
  const running = useRef(false)

  useEffect(
    () => () => {
      live.current++
    },
    []
  )

  const run = async (action: (current: () => boolean) => Promise<void>): Promise<void> => {
    if (running.current || disabled) return
    running.current = true
    const generation = ++live.current
    const current = (): boolean => generation === live.current
    setBusy(true)
    setMessage('')
    try {
      await action(current)
    } catch {
      if (current()) {
        setPreview(null)
        setConfirmed(false)
        setMessage(
          'Source or question could not be verified. Review the current mapping and preview again.'
        )
      }
    } finally {
      running.current = false
      if (current()) setBusy(false)
    }
  }
  const choose = (next: Selection): void => {
    setSelection(next)
    setPreview(null)
    setEdited('')
    setConfirmed(false)
    setPermission(false)
  }
  const generate = (revised?: string): void => {
    setConfirmed(false)
    setPermission(false)
    void run(async (current) => {
      const expected = selection
      const packet = await api<Preview>('POST', BASE + '/preview', {
        ...expected,
        ...(revised === undefined ? {} : { edited_prompt: revised })
      })
      if (!current()) return
      if (!matches(packet, expected, revised)) throw Error('Invalid source question preview')
      setPreview(packet)
      setEdited(packet.prompt)
    })
  }
  const exactReview = preview !== null && edited.trim() === preview.prompt
  const canSave = exactReview && confirmed && permission && !busy && !disabled
  const save = (): void => {
    if (!canSave || !preview) return
    void run(async (current) => {
      await api('POST', BASE + '/save', {
        ...selection,
        edited_prompt: edited.trim(),
        review_digest: preview.review_digest,
        confirmed: true,
        allow_private_use: true
      })
      if (!current()) return
      setOpen(false)
      setPreview(null)
      setEdited('')
      setConfirmed(false)
      setPermission(false)
      setMessage('Private historical question saved. Start timed practice from the bank.')
      onSaved()
    })
  }

  return (
    <section
      aria-label="Offline source question builder"
      className="mt-3 space-y-2 rounded-lg border border-line p-3"
    >
      {!open ? (
        <Button
          type="button"
          variant="secondary"
          disabled={busy || disabled}
          onClick={() => {
            setOpen(true)
            void run(async (current) => {
              const tree = await getSyllabusTree()
              if (current()) setNodes(reviewed(tree))
            })
          }}
        >
          Build from reviewed local source
        </Button>
      ) : (
        <>
          <h3 className="font-medium">Offline source-linked practice</h3>
          <p className="text-sm text-muted">
            Deterministic directive templates, not official UPSC questions or AI-generated facts.
            Only a currently reviewed microtheme with an exact owner-mapped local PDF passage can be
            previewed. Save requires your review.
          </p>
          <label className="block text-sm">
            Reviewed microtheme
            <select
              aria-label="Reviewed microtheme"
              disabled={busy || disabled}
              className="mt-1 block w-full rounded border border-line bg-surface p-2"
              value={selection.node_id}
              onChange={(event) => choose({ ...selection, node_id: event.target.value })}
            >
              <option value="">Choose a reviewed microtheme</option>
              {nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.title}
                </option>
              ))}
            </select>
          </label>
          {!busy && nodes.length === 0 && (
            <p className="text-sm text-muted">
              No reviewed microthemes found. Review one in Syllabus and map a local PDF passage
              first.
            </p>
          )}
          <label className="block text-sm">
            Practice directive
            <select
              aria-label="Practice directive"
              value={selection.directive}
              disabled={busy || disabled}
              onChange={(event) =>
                choose({ ...selection, directive: event.target.value as Directive })
              }
            >
              <option>Discuss</option>
              <option>Analyse</option>
              <option>Evaluate</option>
            </select>
          </label>
          <label className="block text-sm">
            Source question format
            <select
              aria-label="Source question format"
              value={selection.marks}
              disabled={busy || disabled}
              onChange={(event) =>
                choose({ ...selection, marks: event.target.value === '15' ? 15 : 10 })
              }
            >
              <option value="10">10 marks · 150 words · 7 minutes</option>
              <option value="15">15 marks · 250 words · 11 minutes</option>
            </select>
          </label>
          <Button disabled={!selection.node_id || busy || disabled} onClick={() => generate()}>
            Preview source question
          </Button>
          {preview && (
            <div className="space-y-2 border-t border-line pt-2">
              <p className="text-sm text-muted">
                Verified local source at preview · PDF {preview.source.document_id} · Page{' '}
                {preview.source.page} · Paragraph locator {preview.source.chunk_id}
              </p>
              <blockquote className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-sm">
                {preview.source.quote}
              </blockquote>
              <label className="block text-sm">
                Edit practice question
                <textarea
                  aria-label="Edit practice question"
                  className="mt-1 block w-full rounded border border-line bg-surface p-2"
                  rows={4}
                  maxLength={2000}
                  value={edited}
                  disabled={busy || disabled}
                  onChange={(event) => {
                    setEdited(event.target.value)
                    setConfirmed(false)
                    setPermission(false)
                  }}
                />
              </label>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || disabled || !edited.trim()}
                onClick={() => generate(edited)}
              >
                Review exact edited question
              </Button>
              <p className="text-sm text-muted">
                Saved prompt and attribution are historical owner-approved practice; the source will
                not be claimed current or official during later practice. The quoted PDF passage is
                not copied into the bank automatically.
              </p>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!exactReview || busy || disabled}
                  checked={confirmed && exactReview}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                I confirm this exact reviewed practice question.
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!exactReview || busy || disabled}
                  checked={permission && exactReview}
                  onChange={(event) => setPermission(event.target.checked)}
                />
                I may use the selected local source privately.
              </label>
              <Button type="button" disabled={!canSave} onClick={save}>
                Save reviewed source question
              </Button>
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setOpen(false)
              setPreview(null)
              setEdited('')
              setConfirmed(false)
              setPermission(false)
              setMessage('')
            }}
          >
            Cancel source question
          </Button>
        </>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  )
}
