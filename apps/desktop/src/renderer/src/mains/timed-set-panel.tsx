import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import type { Attempt } from './attempt-forms'

type Schemas = components['schemas']
type Question = Schemas['MainsQuestionOut']
type Set = Schemas['TimedSetOut']
const CURRENT = '/mains/sets/current'

export function TimedSetPanel({
  attemptState,
  onAttempt
}: {
  attemptState: string
  onAttempt: (attempt: Attempt) => void
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [plan, setPlan] = useState<Set | null>(null)
  const [bank, setBank] = useState<Question[] | null>(null)
  const [picked, setPicked] = useState<Question[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!expanded) return
    let current = true
    void api<Set | null>('GET', CURRENT)
      .then((value) => {
        if (current) {
          setPlan(value)
          setLoaded(true)
        }
      })
      .catch(() => {
        if (current) setError('The saved writing set could not load.')
      })
    return () => {
      current = false
    }
  }, [attemptState, expanded])

  const act = async (action: () => Promise<void>): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (failure) {
      const detail =
        failure instanceof ApiError ? (failure.body as { detail?: unknown } | null)?.detail : null
      setError(typeof detail === 'string' ? detail : 'Could not update your timed set.')
    } finally {
      setBusy(false)
    }
  }

  const loadBank = (before?: number): void => {
    void act(async () => {
      const page = await api<Schemas['MainsQuestionPage']>(
        'GET',
        before === undefined
          ? '/mains/questions?limit=20'
          : `/mains/questions?limit=20&before_id=${before}`
      )
      setBank((previous) =>
        before === undefined ? page.items : [...(previous ?? []), ...page.items]
      )
      setCursor(page.next_before_id)
    })
  }

  const create = (): void => {
    void act(async () => {
      const next = await api<Set>('POST', '/mains/sets', {
        questions: picked.map(({ id, revision }) => ({
          question_id: id,
          question_revision: revision
        }))
      })
      setPlan(next)
      setBank(null)
      setPicked([])
    })
  }

  const start = (): void => {
    if (!plan?.can_start_next) return
    void act(async () => {
      const outcome = await api<Schemas['TimedSetStartOut']>('POST', `${CURRENT}/next`, {
        set_id: plan.id,
        revision: plan.revision
      })
      setPlan(outcome.set)
      onAttempt(outcome.attempt)
    })
  }

  const resume = (id: number): void => {
    void act(async () => onAttempt(await api<Attempt>('GET', `/mains/attempts/${id}`)))
  }

  const discard = (): void => {
    if (!plan) return
    void act(async () => {
      await api<null>('DELETE', CURRENT, {
        set_id: plan.id,
        revision: plan.revision,
        confirm: true
      })
      setPlan(null)
      setConfirm(false)
    })
  }

  const activeId = plan?.items.find((item) => item.attempt_status === 'draft')?.attempt_id

  return (
    <Card role="region" aria-label="Timed writing set">
      <h2 className="text-xl font-semibold">Timed writing set</h2>
      <p className="mt-1 text-sm text-muted">
        Choose two or three private bank questions in order. Each starts only when you choose it,
        with the existing answer timer and self-review. This is not an official paper or a new
        score.
      </p>
      {!expanded && (
        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          onClick={() => setExpanded(true)}
        >
          Open timed writing set
        </Button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {loaded && !plan && (
        <>
          {!bank && (
            <Button
              type="button"
              className="mt-3"
              variant="secondary"
              disabled={busy}
              onClick={() => loadBank()}
            >
              Choose questions for a set
            </Button>
          )}
          {bank && (
            <div className="mt-3 space-y-3">
              <p className="text-sm font-semibold">Your order: {picked.length} of 3 selected</p>
              {picked.length > 0 && (
                <ol className="list-decimal space-y-1 pl-5">
                  {picked.map((item) => (
                    <li key={item.id} className="text-sm">
                      {item.topic} · {item.marks} marks
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setPicked((old) => old.filter(({ id }) => id !== item.id))}
                      >
                        Remove from set
                      </Button>
                    </li>
                  ))}
                </ol>
              )}
              {bank.length === 0 && (
                <p className="text-sm text-muted">
                  Save some prompts in your private question bank first.
                </p>
              )}
              <ul className="space-y-2" aria-label="Saved writing prompts">
                {bank.map((item) => (
                  <li className="rounded-lg border border-line p-2" key={item.id}>
                    <p className="text-xs text-muted">
                      {item.topic} · {item.marks} marks
                    </p>
                    <p className="my-1 text-sm">{item.prompt}</p>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        busy || picked.length >= 3 || picked.some(({ id }) => id === item.id)
                      }
                      onClick={() => setPicked((old) => [...old, item])}
                    >
                      Add to set
                    </Button>
                  </li>
                ))}
              </ul>
              {cursor !== null && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => loadBank(cursor)}
                >
                  Older prompts
                </Button>
              )}
              <Button type="button" disabled={busy || picked.length < 2} onClick={create}>
                Save ordered set
              </Button>
            </div>
          )}
        </>
      )}
      {plan && (
        <>
          <p className="mt-3 text-sm font-medium">
            {plan.items.filter((item) => item.attempt_status === 'submitted').length} of{' '}
            {plan.items.length} answers submitted
          </p>
          <ol className="my-2 list-decimal space-y-1 pl-5">
            {plan.items.map((item) => (
              <li key={item.question_id} className="text-sm">
                {item.topic} · {item.marks} marks · {item.attempt_status}
                {!item.frozen_question_available &&
                  item.attempt_status === 'not-started' &&
                  ' · Bank version unavailable'}
              </li>
            ))}
          </ol>
          {plan.blocked_reason && (
            <p className="my-2 text-sm text-muted">
              {plan.blocked_reason === 'question-changed'
                ? 'The next bank question changed. Rebuild the set rather than substituting it.'
                : plan.blocked_reason === 'attempt-removed'
                  ? 'A prior set attempt was removed. Rebuild this set to continue.'
                  : 'An unrelated draft is active. Finish it before continuing this set.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {plan.can_start_next && (
              <Button type="button" disabled={busy} onClick={start}>
                Start next set question
              </Button>
            )}
            {activeId != null && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => resume(activeId)}
              >
                Resume set answer
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirm(true)}>
              Discard this set
            </Button>
          </div>
          {confirm && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line p-2">
              <p className="text-sm">Your separate saved answers and bank questions will stay.</p>
              <Button type="button" variant="danger" disabled={busy} onClick={discard}>
                Discard set, keep answers
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                Keep set
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
