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
import { Card } from '../components/ui/card'

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const message = (error.body as { detail?: unknown } | null)?.detail
    if (typeof message === 'string') return message
  }
  return 'Could not update your local Bouncer set. Try again.'
}

export function BouncerMark({ questionId }: { questionId: string }): React.JSX.Element {
  const [mark, setMark] = useState<PyqBouncerMark | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
        {mark?.current
          ? 'Remove from Bouncer set'
          : mark?.saved
            ? 'Save current revision as Bouncer'
            : 'Save as Bouncer'}
      </Button>
      {mark?.current && (
        <p role="status" className="text-sm text-muted">
          Saved to your Bouncer set.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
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
  const [rows, setRows] = useState<PyqBouncer[] | null>(null)
  const [suggestions, setSuggestions] = useState<PyqBouncerSuggestion[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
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
    <section aria-label="Bouncer set" className="flex max-w-3xl flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <Button disabled={busy} onClick={onBack}>
          Back to PYQ Lab
        </Button>
        <h1 className="text-xl font-semibold">Bouncer set</h1>
      </header>
      <p className="text-sm text-muted">
        Questions for practising when to skip. Suggestions below carry their reasons — nothing is
        saved until you confirm it. A Bouncer label does not rate difficulty or change the practice
        score.
      </p>
      {suggestions.filter((q) => !dismissed.has(q.question_id)).length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="font-semibold">Suggested bouncers — confirm karna tumhara call hai</h2>
          <ul aria-label="Bouncer suggestions" className="flex flex-col gap-3">
            {suggestions
              .filter((q) => !dismissed.has(q.question_id))
              .map((q) => (
                <li key={q.question_id}>
                  <Card className="flex flex-col gap-2">
                    <p className="text-sm text-muted">
                      {q.year} Prelims GS-I · Question {q.number}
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
                        Confirm — add to Bouncer set
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          setDismissed((previous) => new Set(previous).add(q.question_id))
                        }
                      >
                        Not a bouncer for me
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
            {error}
          </p>
          {rows === null && (
            <Button
              onClick={() => {
                setError(null)
                setReload((n) => n + 1)
              }}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      {!rows && !error && <p role="status">Loading saved questions…</p>}
      {rows?.length === 0 && (
        <p>Open a verified Prelims GS-I question and choose Save as Bouncer.</p>
      )}
      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-3">
          {rows.map((q) => (
            <li key={q.question_id}>
              <Card className="flex flex-col gap-2">
                <p className="text-sm text-muted">
                  {q.year} Prelims GS-I · Question {q.number}
                </p>
                <p className="font-semibold">{q.stem}</p>
                <p className="text-sm text-muted">
                  Manually selected or explicitly confirmed by you.
                </p>
                {!q.current && (
                  <p className="text-sm text-muted">
                    This revision changed. Verify and save the current prompt before practising it
                    here.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {q.current ? (
                    <Button
                      disabled={busy}
                      onClick={() => void act(() => onPractise(q.question_id))}
                    >
                      Practise saved Bouncer
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => void act(() => onOpen(q.question_id))}>
                      Open revised question
                    </Button>
                  )}
                  <Button disabled={busy} onClick={() => void remove(q.question_id)}>
                    Remove from set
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
