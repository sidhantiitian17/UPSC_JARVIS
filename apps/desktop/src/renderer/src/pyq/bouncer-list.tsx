import { useEffect, useState } from 'react'
import {
  ApiError,
  getPyqBouncerMark,
  getPyqBouncerSuggestions,
  getPyqBouncers,
  markPyqBouncer,
  removePyqBouncer,
  type PyqBouncer,
  type PyqBouncerSuggestion,
  type PyqBouncerMark
} from '../api/client'
import { Button } from '../components/ui/button'
import { usePyqNotebookThemesText } from '../i18n/screens/pyq-notebook-themes'
import { Card } from '../components/ui/card'

type BouncerError = { key: 'bouncerError' } | { detail: string }
function describe(error: unknown): BouncerError | null {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message ? { detail: message } : null
  }
  return { key: 'bouncerError' }
}

export function BouncerMark({ questionId }: { questionId: string }): React.JSX.Element {
  const text = usePyqNotebookThemesText()
  const [mark, setMark] = useState<PyqBouncerMark | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<BouncerError | null>(null)

  useEffect(() => {
    let live = true
    getPyqBouncerMark(questionId)
      .then((next) => live && setMark(next))
      .catch((e) => live && setError(describe(e)))
    return () => {
      live = false
    }
  }, [questionId])

  async function toggle(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setMark(await (mark?.current ? removePyqBouncer(questionId) : markPyqBouncer(questionId)))
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button onClick={() => void toggle()} disabled={busy || mark === null}>
        {text(mark?.current ? 'removeBouncer' : mark?.saved ? 'saveRevision' : 'saveBouncer')}
      </Button>
      {mark?.current && (
        <p role="status" className="text-sm text-muted">
          {text('bouncerSaved')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {'detail' in error ? error.detail : text(error.key)}
        </p>
      )}
    </div>
  )
}

export function BouncerList({
  onBack,
  onPractise,
  onOpen
}: {
  onBack: () => void
  onPractise: (id: string) => Promise<void>
  onOpen: (id: string) => Promise<void>
}): React.JSX.Element {
  const text = usePyqNotebookThemesText()
  const [rows, setRows] = useState<PyqBouncer[] | null>(null)
  const [suggestions, setSuggestions] = useState<PyqBouncerSuggestion[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [error, setError] = useState<BouncerError | null>(null)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    getPyqBouncers()
      .then((next) => live && setRows(next))
      .catch((e) => live && setError(describe(e)))
    getPyqBouncerSuggestions()
      .then((next) => live && setSuggestions(next))
      .catch(() => live && setSuggestions([]))
    return () => {
      live = false
    }
  }, [reload])

  async function act(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmSuggestion(id: string): Promise<void> {
    await act(async () => {
      await markPyqBouncer(id)
      setSuggestions((previous) => previous.filter((q) => q.question_id !== id))
      setRows(await getPyqBouncers())
    })
  }

  async function remove(id: string): Promise<void> {
    await act(async () => {
      await removePyqBouncer(id)
      setRows((previous) => previous?.filter((q) => q.question_id !== id) ?? null)
    })
  }

  return (
    <section aria-label={text('bouncer')} className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          {text('backLab')}
        </Button>
        <h1 className="text-xl font-semibold">{text('bouncer')}</h1>
      </header>
      <p className="text-sm text-muted">{text('bouncerIntro')}</p>
      {suggestions.filter((q) => !dismissed.has(q.question_id)).length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="font-semibold">{text('suggested')}</h2>
          <ul aria-label={text('suggestions')} className="flex flex-col gap-3">
            {suggestions
              .filter((q) => !dismissed.has(q.question_id))
              .map((q) => (
                <li key={q.question_id}>
                  <Card className="flex flex-col gap-2">
                    <p className="text-sm text-muted">
                      {text('bouncerQuestion', { year: q.year, number: q.number })}
                    </p>
                    <p className="font-semibold">{q.stem}</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
                      {q.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="primary"
                        disabled={busy}
                        onClick={() => void confirmSuggestion(q.question_id)}
                      >
                        {text('confirmBouncer')}
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          setDismissed((previous) => new Set(previous).add(q.question_id))
                        }
                      >
                        {text('dismiss')}
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
          </ul>
        </div>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {'detail' in error ? error.detail : text(error.key)}
          </p>
          {rows === null && (
            <Button
              onClick={() => {
                setError(null)
                setReload((n) => n + 1)
              }}
            >
              {text('retry')}
            </Button>
          )}
        </div>
      )}
      {!rows && !error && <p role="status">{text('loadingBouncer')}</p>}
      {rows?.length === 0 && <p>{text('emptyBouncer')}</p>}
      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-3">
          {rows.map((q) => (
            <li key={q.question_id}>
              <Card className="flex flex-col gap-2">
                <p className="text-sm text-muted">
                  {text('bouncerQuestion', { year: q.year, number: q.number })}
                </p>
                <p className="font-semibold">{q.stem}</p>
                <p className="text-sm text-muted">{text('manual')}</p>
                {!q.current && <p className="text-sm text-muted">{text('changedBouncer')}</p>}
                <div className="flex flex-wrap gap-2">
                  {q.current ? (
                    <Button
                      disabled={busy}
                      onClick={() => void act(() => onPractise(q.question_id))}
                    >
                      {text('practise')}
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => void act(() => onOpen(q.question_id))}>
                      {text('revised')}
                    </Button>
                  )}
                  <Button disabled={busy} onClick={() => void remove(q.question_id)}>
                    {text('removeSet')}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
