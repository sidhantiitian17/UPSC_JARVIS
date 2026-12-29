import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client'
import { Button } from '../../components/ui/button'
import { Card } from '../../components/ui/card'
import { useGate } from '../../gate/gate-host'
import { explain } from './repair-api'

const BookletViewer = lazy(() => import('../booklet-viewer'))
const field = 'rounded-lg border border-line bg-app-bg p-2'
type Language = 'en' | 'hi'
type State = 'pending' | 'compared' | 'deferred' | 'needs_correction'
type Decision = Exclude<State, 'pending'>
type Location = { page: number; column: number }
type Comparison = {
  decision: Decision
  note: string
  stem?: string | null
  options?: string[] | null
  source?: Location[] | null
}
type Item = {
  id: string
  booklet_id: string
  language: Language
  number: number
  edition_sha: string
  report_sha: string
  revision: string
  edition_current: boolean
  comparison_state: State
  comparison: Comparison | null
  candidate: {
    number: number
    status: 'draft' | 'failed' | 'missing'
    reasons: string[]
    source: Location[]
    stem: string
    options: Record<string, string>
  }
}
type Queue = { counts: Record<State, number>; item: Item | null }
const STATES: { id: State; label: string }[] = [
  { id: 'pending', label: 'Pending' },
  { id: 'compared', label: 'Manually compared' },
  { id: 'deferred', label: 'Deferred' },
  { id: 'needs_correction', label: 'Needs correction' }
]
const keyOf = (loc: Location): string => `${loc.page}:${loc.column}`
function locations(raw: string): Location[] | null {
  if (!raw.trim()) return []
  const parts = raw.split(',').map((x) => x.trim())
  if (parts.length > 320 || !parts.every((x) => /^[1-9][0-9]{0,2}:[12]$/.test(x))) return null
  const parsed = parts.map((x) => {
    const [page, column] = x.split(':').map(Number)
    return { page, column }
  })
  if (parsed.some((loc) => loc.page > 160) || new Set(parsed.map(keyOf)).size !== parsed.length)
    return null
  return parsed.sort((a, b) => a.page - b.page || a.column - b.column)
}
function decode(base64: string): ArrayBuffer {
  if (base64.length > Math.ceil((64 * 1024 * 1024) / 3) * 4)
    throw new Error('Booklet is too large.')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

function ComparisonForm({
  item,
  onSaved,
  onSkip
}: {
  item: Item
  onSaved: () => void
  onSkip: () => void
}): React.JSX.Element {
  const [stem, setStem] = useState(item.comparison?.stem ?? item.candidate.stem)
  const [options, setOptions] = useState(
    item.comparison?.options ?? ['a', 'b', 'c', 'd'].map((x) => item.candidate.options[x] ?? '')
  )
  const [locationText, setLocations] = useState(
    (item.comparison?.source ?? item.candidate.source).map(keyOf).join(', ')
  )
  const [note, setNote] = useState(item.comparison?.note ?? '')
  const [confirmed, setConfirmed] = useState(false)
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null)
  const [page, setPage] = useState(item.candidate.source[0]?.page ?? 1)
  const [visited, setVisited] = useState<number[]>([])
  const [request, setRequest] = useState(0)
  const recordRenderedPage = useCallback((rendered: number) => {
    setVisited((pages) => (pages.includes(rendered) ? pages : [...pages, rendered]))
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const source = locations(locationText)
  const sourcePages = [...new Set((source ?? []).map((loc) => loc.page))]
  const allRegions = item.candidate.source.every((loc) =>
    source?.some((s) => keyOf(s) === keyOf(loc))
  )
  const complete = stem.trim() && options.every((o) => o.trim()) && source?.length && allRegions
  const comparisonReady = Boolean(
    bytes && complete && sourcePages.every((p) => visited.includes(p))
  )

  async function open(): Promise<void> {
    setBytes(null)
    setVisited([])
    setConfirmed(false)
    setBusy(true)
    setError(null)
    try {
      const file = await api<{ base64: string }>(
        'GET',
        `/pyq/lab/booklets/${encodeURIComponent(item.booklet_id)}/file`
      )
      setBytes(decode(file.base64))
      const first = sourcePages[0] ?? 1
      setPage(first)
    } catch (e) {
      setError(explain(e, 'Could not open the exact saved booklet. No download was attempted.'))
    } finally {
      setBusy(false)
    }
  }
  async function save(decision: Decision): Promise<void> {
    if (
      busy ||
      !item.edition_current ||
      (decision === 'compared' && (!comparisonReady || !confirmed))
    )
      return
    setBusy(true)
    setError(null)
    try {
      await api(
        'PUT',
        `/pyq/companion/items/${encodeURIComponent(item.id).replace(/%3A/g, ':')}`,
        {
          expected_revision: item.revision,
          edition_sha: item.edition_sha,
          decision,
          owner_confirmed: true,
          ...(decision === 'compared' ? { stem, options, source } : {}),
          note
        },
        false
      )
      onSaved()
    } catch (e) {
      setError(explain(e, 'Could not save your comparison. Reload the queue before retrying.'))
      setBusy(false)
    }
  }
  const edit = (): void => setConfirmed(false)
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="font-semibold">
        {item.language === 'en' ? 'English' : 'Hindi'} · {item.booklet_id} · Q
        {String(item.number).padStart(3, '0')}
      </h2>
      <p className="text-sm text-muted">
        Parser status: {item.candidate.status}. Saved owner state:{' '}
        {item.comparison_state.replace('_', ' ')}.
      </p>
      <p className="text-xs break-all text-muted">Pinned edition: {item.edition_sha}</p>
      {!item.edition_current && (
        <p role="alert">
          This edition is no longer the pinned original. All save actions are blocked.
        </p>
      )}
      {item.candidate.reasons.length > 0 && (
        <ul aria-label="Parser flags" className="list-disc pl-5">
          {item.candidate.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}
      {item.candidate.source.length > 0 ? (
        <ul aria-label="Original source regions">
          {item.candidate.source.map((loc) => (
            <li key={keyOf(loc)}>
              Page {loc.page}, column {loc.column}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          No exact source page was located. Enter the actual printed region only after finding it in
          the saved original.
        </p>
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Question text
            <textarea
              rows={7}
              className={field}
              maxLength={24000}
              value={stem}
              onChange={(e) => {
                setStem(e.target.value)
                edit()
              }}
            />
          </label>
          {options.map((o, i) => (
            <label key={i} className="flex flex-col gap-1 text-sm">
              Option {'abcd'[i]}
              <input
                className={field}
                maxLength={24000}
                value={o}
                onChange={(e) => {
                  setOptions(options.map((v, j) => (i === j ? e.target.value : v)))
                  edit()
                }}
              />
            </label>
          ))}
          <label className="flex flex-col gap-1 text-sm">
            Exact page:column regions (comma-separated)
            <input
              className={field}
              maxLength={2500}
              value={locationText}
              onChange={(e) => {
                setLocations(e.target.value)
                setVisited([])
                edit()
              }}
            />
          </label>
          {(!source || !allRegions) && (
            <p role="alert">
              Enter unique valid regions and retain every original cited page and column.
            </p>
          )}
          <label className="flex flex-col gap-1 text-sm">
            Owner note
            <textarea
              className={field}
              value={note}
              maxLength={2000}
              onChange={(e) => {
                setNote(e.target.value)
                edit()
              }}
            />
          </label>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <Button disabled={busy || !item.edition_current} onClick={() => void open()}>
            Open saved booklet
          </Button>
          {bytes && (
            <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Cited pages">
                {sourcePages.map((p) => (
                  <Button
                    key={p}
                    aria-pressed={page === p}
                    onClick={() => {
                      setPage(p)
                      setVisited((pages) => pages.filter((seen) => seen !== p))
                      setRequest((n) => n + 1)
                      edit()
                    }}
                  >
                    View page {p}
                  </Button>
                ))}
              </div>
              <Suspense fallback={<p>Loading saved booklet…</p>}>
                <BookletViewer
                  key={request}
                  bytes={bytes}
                  initialPage={page}
                  onPageRendered={recordRenderedPage}
                />
              </Suspense>
            </>
          )}
        </div>
      </div>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          disabled={!comparisonReady || busy || !item.edition_current}
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I manually compared the question number, language, complete wording and ordered choices with
        every cited region. This is not verification or an answer key.
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy || !item.edition_current || !comparisonReady || !confirmed}
          onClick={() => void save('compared')}
        >
          Save manual comparison
        </Button>
        <Button disabled={busy || !item.edition_current} onClick={() => void save('deferred')}>
          Defer
        </Button>
        <Button
          disabled={busy || !item.edition_current}
          onClick={() => void save('needs_correction')}
        >
          Needs correction
        </Button>
        <Button disabled={busy} onClick={onSkip}>
          Next without change
        </Button>
      </div>
    </Card>
  )
}

export function CompanionReviewPanel({ onBack }: { onBack: () => void }): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain) {
    return (
      <section>
        <Button onClick={onBack}>Back to Repair queue</Button>
        <p role="status">Private candidates cleared pending privacy verification.</p>
      </section>
    )
  }
  return <CompanionReviewCurrent key={privacyRevision} onBack={onBack} />
}

function CompanionReviewCurrent({ onBack }: { onBack: () => void }): React.JSX.Element {
  const [language, setLanguage] = useState<Language>('en')
  const [state, setState] = useState<State>('pending')
  const [after, setAfter] = useState('')
  const [turn, setTurn] = useState(0)
  const query = `language=${language}&state=${state}${after ? '&after=' + encodeURIComponent(after) : ''}`
  const queryKey = `${query}#${turn}`
  const [loaded, setLoaded] = useState<{ key: string; data: Queue } | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  useEffect(() => {
    let alive = true
    api<Queue>('GET', `/pyq/companion/queue?${query}`)
      .then((data) => {
        if (alive) setLoaded({ key: queryKey, data })
      })
      .catch((e) => {
        if (alive)
          setFailure({
            key: queryKey,
            message: explain(e, 'Could not load the local companion queue.')
          })
      })
    return () => {
      alive = false
    }
  }, [query, queryKey])
  const data = loaded?.key === queryKey ? loaded.data : null
  return (
    <section className="flex max-w-6xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button onClick={onBack}>Back to Repair queue</Button>
        <h1 className="text-2xl font-semibold">Bilingual / multi-page review</h1>
      </header>
      <p className="text-sm text-muted">
        Private unresolved rows accepted from an authorized local report. English and Hindi are
        language views, not additional official questions. These decisions never mark a question
        verified or assign an answer and are not included in study backups.
      </p>
      <div role="group" aria-label="Language" className="flex gap-2">
        <Button
          aria-pressed={language === 'en'}
          onClick={() => {
            setLanguage('en')
            setAfter('')
          }}
        >
          English
        </Button>
        <Button
          aria-pressed={language === 'hi'}
          onClick={() => {
            setLanguage('hi')
            setAfter('')
          }}
        >
          Hindi
        </Button>
      </div>
      <div role="group" aria-label="Owner review state" className="flex flex-wrap gap-2">
        {STATES.map(({ id, label }) => (
          <Button
            key={id}
            aria-pressed={state === id}
            onClick={() => {
              setState(id)
              setAfter('')
            }}
          >
            {label} ({data?.counts[id] ?? '…'})
          </Button>
        ))}
      </div>
      <div>
        <Button onClick={() => setTurn((n) => n + 1)}>Reload queue</Button>
      </div>
      {failure?.key === queryKey ? (
        <p role="alert">{failure.message}</p>
      ) : !data ? (
        <p role="status">Loading private candidates…</p>
      ) : data.item ? (
        <ComparisonForm
          key={data.item.id + ':' + data.item.revision}
          item={data.item}
          onSaved={() => {
            setTurn((n) => n + 1)
          }}
          onSkip={() => setAfter(data.item!.id)}
        />
      ) : (
        <Card>
          <p>
            {after ? 'End of this list.' : 'There are no accepted local candidates in this view.'}
          </p>
          {after && <Button onClick={() => setAfter('')}>Start again</Button>}
        </Card>
      )}
    </section>
  )
}
