import { lazy, Suspense, useEffect, useState } from 'react'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { CompanionReviewPanel } from './companion-review-panel'
import {
  explain,
  getRepairQueue,
  paperName,
  rereadBooklet,
  saveRepair,
  type RepairKind,
  type RepairQueue
} from './repair-api'

const BookletViewer = lazy(() => import('../booklet-viewer'))
const field = 'rounded-lg border border-line bg-app-bg p-2'
const KINDS: { id: RepairKind; label: string }[] = [
  { id: 'compare', label: 'Check before scoring' },
  { id: 'failed', label: 'Text not read' },
  { id: 'minor', label: 'Small faults' }
]
const FLAGS: Record<string, string> = {
  'source-comparison': 'Open the official page and check the number, wording and option order',
  recovered: 'Cut again from the raw text',
  'number-unconfirmed': 'Question number may be wrong',
  'number-from-position': 'Question number worked out from its place',
  'page-unconfirmed': 'Page number may be off by one',
  'duplicate-options': 'Two options look the same',
  'merged-question': 'May hold two questions',
  'incomplete-text': 'A statement or option may be missing',
  'missing-context': 'Its passage or figure is missing',
  'ocr-noise': 'Stray scanner marks'
}

type Item = NonNullable<RepairQueue['question']>

function decode(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

/** The saved official booklet. Nothing is downloaded until the owner presses the button. */
function Original({
  id,
  page,
  onOpen
}: {
  id: string
  page: number | null
  onOpen: () => void
}): React.JSX.Element {
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function open(download: boolean): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      if (download) await api('POST', `/pyq/lab/booklets/${id}/download`)
      const file = await api<{ base64: string }>('GET', `/pyq/lab/booklets/${id}/file`)
      setBytes(decode(file.base64))
      onOpen()
    } catch (e) {
      setError(explain(e, 'Could not open the booklet.'))
    } finally {
      setBusy(false)
    }
  }
  if (bytes)
    return (
      <Suspense fallback={<p>Loading booklet…</p>}>
        <BookletViewer key={page ?? 1} bytes={bytes} initialPage={page ?? 1} />
      </Suspense>
    )
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">
        Question page in the original booklet: {page ?? 'not recorded'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void open(false)}>
          Open saved booklet
        </Button>
        <Button disabled={busy} onClick={() => void open(true)}>
          Download from upsc.gov.in
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

function RepairForm({
  q,
  opened,
  onSaved,
  onSkip
}: {
  q: Item
  opened: boolean
  onSaved: () => void
  onSkip: () => void
}): React.JSX.Element {
  const [stem, setStem] = useState(q.stem)
  const [options, setOptions] = useState(q.options.length === 4 ? q.options : ['', '', '', ''])
  const [compared, setCompared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const complete = stem.trim() !== '' && options.every((o) => o.trim())

  async function save(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await saveRepair(q.id, stem, options)
      onSaved()
    } catch (e) {
      setError(explain(e, 'Could not save. Is the local service running?'))
      setBusy(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {q.review_flags && q.review_flags.length > 0 && (
        <ul aria-label="Why it is here" className="list-disc pl-5 text-sm">
          {q.review_flags.map((flag) => (
            <li key={flag}>{FLAGS[flag] ?? flag}</li>
          ))}
        </ul>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Question text
        <textarea
          rows={8}
          value={stem}
          className={field}
          onChange={(e) => {
            setStem(e.target.value)
            setCompared(false)
          }}
        />
      </label>
      {options.map((option, i) => (
        <label key={i} className="flex flex-col gap-1 text-sm">
          Option {'abcd'[i]}
          <input
            value={option}
            className={field}
            onChange={(e) => {
              setOptions(options.map((o, j) => (j === i ? e.target.value : o)))
              setCompared(false)
            }}
          />
        </label>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          disabled={!opened}
          checked={compared}
          onChange={(e) => setCompared(e.target.checked)}
        />
        The text, the options and question number {q.number} match the booklet.
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy || !compared || !complete}
          onClick={() => void save()}
        >
          Save and next
        </Button>
        <Button disabled={busy} onClick={onSkip}>
          Skip for now
        </Button>
      </div>
      {q.raw_text && (
        <div>
          <p className="text-sm font-semibold">Raw text from the PDF (read-only)</p>
          <pre className="mt-1 whitespace-pre-wrap rounded-lg border border-line p-2 text-sm text-muted">
            {q.raw_text}
          </pre>
        </div>
      )}
    </div>
  )
}

export function RepairPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [companionOpen, setCompanionOpen] = useState(false)
  const [kind, setKind] = useState<RepairKind>('compare')
  const [after, setAfter] = useState<string | undefined>()
  const [turn, setTurn] = useState(0)
  const [queue, setQueue] = useState<RepairQueue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [reading, setReading] = useState(false)

  useEffect(() => {
    let alive = true
    getRepairQueue(kind, after)
      .then((next) => {
        if (!alive) return
        setQueue(next)
        setError(null)
      })
      .catch((e) => alive && setError(explain(e, 'Could not load the repair queue.')))
    return () => {
      alive = false
    }
  }, [kind, after, turn])

  const q = queue?.question ?? null

  async function reread(item: Item): Promise<void> {
    setReading(true)
    setNote(null)
    setError(null)
    try {
      const r = await rereadBooklet(item.year, item.paper)
      setNote(
        `${r.filled} question${r.filled === 1 ? '' : 's'} read from the booklet, ${r.still_failed} still not read.`
      )
      setTurn((n) => n + 1)
    } catch (e) {
      setError(explain(e, 'Could not read the booklet.'))
    } finally {
      setReading(false)
    }
  }

  if (companionOpen)
    return (
      <CompanionReviewPanel
        onBack={() => {
          setCompanionOpen(false)
          setTurn((n) => n + 1)
        }}
      />
    )

  return (
    <section className="flex max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to PYQ Lab</Button>
        <h1 className="text-2xl font-semibold">Repair queue</h1>
        <Button onClick={() => setCompanionOpen(true)}>Bilingual / multi-page review</Button>
      </header>
      <p className="text-sm text-muted">
        Compare each question with its booklet. Saving marks it reviewed, not verified. Use Mark
        verified in PYQ Lab after review.
      </p>
      <div role="group" aria-label="What to repair" className="flex flex-wrap gap-2">
        {KINDS.map(({ id, label }) => (
          <Button
            key={id}
            aria-pressed={kind === id}
            variant={kind === id ? 'primary' : undefined}
            onClick={() => {
              setKind(id)
              setAfter(undefined)
              setNote(null)
            }}
          >
            {label} ({queue ? queue.counts[id] : '…'})
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {note && <p role="status">{note}</p>}
      {queue && !q && (
        <Card>
          <p>{after ? 'You reached the end of this list.' : 'Nothing to repair here.'}</p>
          {after && <Button onClick={() => setAfter(undefined)}>Start again</Button>}
        </Card>
      )}
      {queue && q && (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">
              Prelims {q.year} {paperName(q.paper)} · Q{q.number}
            </h2>
            {queue.booklet && kind === 'failed' && (
              <Button disabled={reading} onClick={() => void reread(q)}>
                Read this paper’s saved booklet again
              </Button>
            )}
          </div>
          <div className="@container">
            <div className="grid gap-4 @min-[50rem]:grid-cols-2">
              <RepairForm
                key={q.id}
                q={q}
                opened={!!queue.booklet && opened === queue.booklet}
                onSaved={() => {
                  setAfter(q.id)
                  setTurn((n) => n + 1)
                }}
                onSkip={() => setAfter(q.id)}
              />
              {queue.booklet ? (
                <Original
                  key={queue.booklet}
                  id={queue.booklet}
                  page={q.page}
                  onOpen={() => setOpened(queue.booklet)}
                />
              ) : (
                <p className="text-sm text-muted">
                  The app has no pinned booklet for this question.
                </p>
              )}
            </div>
          </div>
        </Card>
      )}
    </section>
  )
}
