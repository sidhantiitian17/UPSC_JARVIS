import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import type {} from '@jarvis/shared/src/ipc-ext/ocr-engine'
import { ApiError, api, type LibraryDocument } from '../api/client'
import { requestBackgroundRefresh } from '../background-progress/progress-context'
import { Button } from '../components/ui/button'

type BookOcr = components['schemas']['BookOcr']
type BadPages = components['schemas']['BadPages']
type Engine = components['schemas']['OcrEngineOut']
type Languages = 'eng' | 'hin' | 'eng+hin'
type AutoOcr = components['schemas']['AutoOcr']

const POLL_MS = 1500
const BAD_PAGE_SIZE = 20
const LANGUAGES: [Languages, string][] = [
  ['eng', 'English'],
  ['hin', 'Hindi'],
  ['eng+hin', 'English and Hindi']
]

function reason(e: unknown): string {
  const detail = e instanceof ApiError ? (e.body as { detail?: unknown } | null)?.detail : null
  return typeof detail === 'string' ? detail : 'That did not work. Is the local service running?'
}

/** "Make searchable" for one scanned book: start, progress, pause, resume and remove. */
export function ScannedBookOcr({
  document: book,
  onChanged
}: {
  document: Pick<LibraryDocument, 'id' | 'title'>
  /** the book's paragraphs changed, so its counts should be loaded again */
  onChanged: () => void
}): React.JSX.Element | null {
  const { id, title } = book
  const [state, setState] = useState<BookOcr | null>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [setup, setSetup] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [languages, setLanguages] = useState<Languages | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [polls, setPolls] = useState(0)
  const [bad, setBad] = useState<BadPages | null>(null)

  const [auto, setAuto] = useState<AutoOcr | null>(null)
  const changed = useRef(onChanged)
  useEffect(() => {
    changed.current = onChanged
  })

  const running = state?.status === 'running'
  useEffect(() => {
    let alive = true
    const timer = setTimeout(
      () => {
        api<BookOcr>('GET', `/library/documents/${id}/ocr`)
          .then((next) => {
            if (!alive) return
            setState(next)
            if (running && next.status !== 'running') changed.current()
          })
          .catch(() => undefined) // a missed poll is not an error; the next one tries again
          .finally(() => alive && running && setPolls((n) => n + 1))
      },
      running ? POLL_MS : 0
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [id, running, polls])

  const progress = state ? `${state.status}:${state.pages_done}:${state.pages_failed}` : ''
  useEffect(() => {
    if (!state || state.status === 'none') return
    let alive = true
    api<BadPages>('GET', `/library/documents/${id}/ocr/bad-pages?offset=0&limit=${BAD_PAGE_SIZE}`)
      .then((next) => alive && setBad(next))
      .catch(() => undefined) // the list is a help, not the progress itself
    return () => {
      alive = false
    }
    // progress is the trigger: reload the first slice whenever pages finish or fail
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, progress])

  const moreBad = (): void =>
    void run(async () => {
      if (!bad) return
      const next = await api<BadPages>(
        'GET',
        `/library/documents/${id}/ocr/bad-pages?offset=${bad.pages.length}&limit=${BAD_PAGE_SIZE}`
      )
      setBad({ ...next, pages: [...bad.pages, ...next.pages] })
    })

  useEffect(() => {
    let alive = true
    api<AutoOcr>('GET', '/library/ocr/auto')
      .then((next) => alive && setAuto(next))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(reason(e))
    } finally {
      setBusy(false)
    }
  }

  const act = (action: 'start' | 'pause' | 'resume' | 'cancel', chosen?: Languages): void =>
    void run(async () => {
      setState(
        await api<BookOcr>('POST', `/library/documents/${id}/ocr`, {
          action,
          confirmed: true,
          ...(chosen ? { languages: chosen } : {})
        })
      )
      setSetup(false)
      setRemoving(false)
      requestBackgroundRefresh()
      if (action === 'pause' || action === 'cancel') onChanged()
    })

  const toggleAuto = (enabled: boolean): void =>
    void run(async () => {
      setAuto(
        await api<AutoOcr>('PUT', '/library/ocr/auto', {
          enabled,
          languages: auto?.languages ?? 'eng',
          confirmed: true
        })
      )
    })

  const exportSearchable = (): void =>
    void run(async () => {
      const { base64 } = await api<{ base64: string }>(
        'GET',
        `/library/documents/${id}/ocr/searchable-pdf`
      )
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let at = 0; at < binary.length; at += 32768) {
        const end = Math.min(at + 32768, binary.length)
        for (let i = at; i < end; i += 1) bytes[i] = binary.charCodeAt(i)
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      const link = document.createElement('a')
      link.href = url
      // Bounded stem so a long title stays under Windows' 255-char filename limit.
      link.download = `${title.slice(0, 80).replace(/[. ]+$/, '') || 'book'}-searchable.pdf`
      link.click()
      URL.revokeObjectURL(url)
    })

  const check = (): void =>
    void run(async () => {
      setSetup(true)
      setEngine(await api<Engine>('GET', '/library/ocr/engine'))
    })

  const pickEngine = (): void =>
    void run(async () => {
      const path = await window.jarvis.ext?.['ocr-engine']?.pick()
      if (path)
        setEngine(await api<Engine>('PUT', '/library/ocr/engine', { path, confirmed: true }))
    })

  if (!state) return null
  const offered = LANGUAGES.filter(([code]) =>
    code.split('+').every((part) => engine?.languages.includes(part))
  )
  const chosen = languages ?? offered[0]?.[0]
  const confidence =
    state.confidence == null ? '' : ` · average confidence ${Math.round(state.confidence)}%`
  const failed = state.pages_failed > 0 ? ` · ${state.pages_failed} could not be read` : ''

  return (
    <section
      aria-label={`Make ${title} searchable`}
      className="flex w-full flex-col gap-2 text-sm text-muted"
    >
      {state.status !== 'none' && (
        <>
          <p>
            {running && 'Reading page images on this computer: '}
            {state.status === 'paused' && 'Paused: '}
            {state.status === 'done' && 'Searchable: '}
            {state.pages_done} of {state.page_count} pages{failed}
            {confidence}
          </p>
          {state.status !== 'done' && (
            <progress
              aria-label={`Pages of ${title} read`}
              max={state.page_count}
              value={state.pages_done + state.pages_failed}
              className="h-2 w-full accent-accent"
            />
          )}
          {state.status === 'done' && (
            <p className="text-xs">
              This is OCR text, a machine reading. Confidence is Tesseract’s own figure, not proven
              accuracy. Check names, dates and numbers against the page.
            </p>
          )}
        </>
      )}
      {state.message && <p className="text-warning">{state.message}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}

      {state.status !== 'none' && bad && bad.total > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-medium">
            Pages to check ({bad.total}): failed pages and pages read with low confidence (below{' '}
            {Math.round(bad.threshold)}%). Check them against the page image.
          </p>
          <ul className="list-inside list-disc">
            {bad.pages.map((page) => (
              <li key={page.page}>
                Page {page.page} —{' '}
                {page.reason === 'failed'
                  ? 'could not be read'
                  : `low confidence ${Math.round(page.confidence ?? 0)}%`}
              </li>
            ))}
          </ul>
          {bad.pages.length < bad.total && (
            <div>
              <Button variant="ghost" disabled={busy} onClick={moreBad}>
                Show more pages to check ({bad.total - bad.pages.length} more)
              </Button>
            </div>
          )}
        </div>
      )}

      {auto && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={auto.enabled}
            disabled={busy}
            onChange={(e) => toggleAuto(e.target.checked)}
          />
          Read scanned books automatically when I add them (off unless you turn it on)
        </label>
      )}
      {state.pages_done > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" disabled={busy} onClick={exportSearchable}>
            Export searchable PDF
          </Button>
        </div>
      )}

      {removing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>Remove the OCR text of this book? The PDF stays as it is.</span>
          <Button variant="danger" disabled={busy} onClick={() => act('cancel')}>
            Remove OCR text
          </Button>
          <Button disabled={busy} onClick={() => setRemoving(false)}>
            Keep it
          </Button>
        </div>
      ) : (
        !setup && (
          <div className="flex flex-wrap gap-2">
            {state.status === 'none' && (
              <Button disabled={busy} aria-label={`Make searchable: ${title}`} onClick={check}>
                Make searchable
              </Button>
            )}
            {running && (
              <Button disabled={busy} onClick={() => act('pause')}>
                Pause reading
              </Button>
            )}
            {state.status === 'paused' && (
              <>
                <Button disabled={busy} onClick={() => act('resume')}>
                  Resume reading
                </Button>
                <Button variant="ghost" disabled={busy} onClick={check}>
                  Tesseract and language
                </Button>
              </>
            )}
            {state.status === 'done' && state.pages_failed > 0 && (
              <Button disabled={busy} onClick={() => act('resume')}>
                Retry failed pages
              </Button>
            )}
            {state.status !== 'none' && (
              <Button variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
                {state.status === 'done' ? 'Remove OCR text…' : 'Cancel reading…'}
              </Button>
            )}
          </div>
        )
      )}

      {setup && (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
          {!engine && busy && <p>Looking for Tesseract…</p>}
          {engine && !engine.available && (
            <p>
              Tesseract OCR was not found on this computer. It is a free program. Install it, then
              check again, or pick where it is.
            </p>
          )}
          {engine?.available && (
            <p>
              Tesseract {engine.version} found. Pages are read on this computer and nothing is
              uploaded. It can take a while; you can pause or keep using the app.
            </p>
          )}
          {engine?.available && offered.length === 0 && (
            <p>It has no English or Hindi data. Install one of them, then check again.</p>
          )}
          {offered.length > 0 && (
            <label className="flex items-center gap-2">
              Language of the book
              <select
                value={chosen}
                onChange={(e) => setLanguages(e.target.value as Languages)}
                className="min-h-10 rounded-lg border border-line bg-app-bg px-2"
              >
                {offered.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {offered.length > 0 && (
              <Button disabled={busy} onClick={() => act('start', chosen)}>
                Start reading pages
              </Button>
            )}
            {engine && offered.length === 0 && (
              <Button disabled={busy} onClick={check}>
                Check again
              </Button>
            )}
            {engine && (
              <Button variant="ghost" disabled={busy} onClick={pickEngine}>
                Pick the Tesseract program…
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={() => setSetup(false)}>
              Close
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
