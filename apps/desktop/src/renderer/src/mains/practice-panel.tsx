import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { ApiError, api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { DraftAnswer, SelfReview, StartPractice, type Attempt } from './attempt-forms'
import { EvidencePanel } from './evidence-panel'
import { DirectiveCoach } from './directive-coach'
import { LocalFeedbackPanel } from './local-feedback-panel'
import { OutlinePanel } from './outline-panel'
import { DailyAnswer } from './daily-answer'
import { ExamPaper, PaperMainsQuestion } from '../components/exam-paper'
import { ORIGIN_NAMES, PAPER_NAMES, printedWords } from './bank-meta'
import { QuestionBank } from './question-bank'
import { ReferenceComparison } from './reference-comparison'
import { TopperDiff } from './topper-diff'
import { ValueBank } from './value-bank'
import { TimedSetPanel } from './timed-set-panel'

type Summary = components['schemas']['MainsAttemptSummary']
type Question = components['schemas']['MainsQuestionOut']
const ATTEMPTS = '/mains/attempts'

export function PracticePanel(): React.JSX.Element {
  const [current, setCurrent] = useState<Attempt | null>(null)
  const [history, setHistory] = useState<Summary[]>([])
  const [ready, setReady] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [autosaveFailed, setAutosaveFailed] = useState(false)
  const lock = useRef(false)
  // The newest server copy of each attempt, and one queue so writes never race on its revision.
  const known = useRef(new Map<number, Attempt>())
  const writes = useRef<Promise<unknown>>(Promise.resolve())
  const practiceHeading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let mounted = true
    void Promise.all([
      api<Attempt | null>('GET', `${ATTEMPTS}/active`),
      api<Summary[]>('GET', ATTEMPTS)
    ])
      .then(([active, recent]) => {
        if (!mounted) return
        setHistory(recent)
        if (active) known.current.set(active.id, active)
        setCurrent(active)
        setReady(true)
      })
      .catch(() => {
        if (mounted) setError('Practice history could not load.')
      })
    return () => {
      mounted = false
    }
  }, [loadKey])

  const action = async (fn: () => Promise<void>, fallback: string): Promise<void> => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'A saved practice state changed. Reload it before continuing.'
          : fallback
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const queue = <T,>(write: () => Promise<T>): Promise<T> => {
    const next = writes.current.then(write)
    writes.current = next.catch(() => undefined)
    return next
  }

  const autosave = (id: number, answer: string): void => {
    void queue(async () => {
      const latest = known.current.get(id)
      if (!latest || latest.status !== 'draft' || latest.answer === answer) return
      const saved = await api<Attempt>('PUT', `${ATTEMPTS}/${id}/draft`, {
        answer,
        revision: latest.revision
      })
      known.current.set(id, saved)
      setCurrent((open) => (open?.id === id ? saved : open))
      setAutosaveFailed(false)
    }).catch(() => setAutosaveFailed(true))
  }

  const show = (attempt: Attempt): void => {
    known.current.set(attempt.id, attempt)
    setAutosaveFailed(false)
    setCurrent(attempt)
    setConfirmDelete(false)
    const { id, source, prompt, marks, status, started_ms, finished_ms, score_pct } = attempt
    const summary: Summary = {
      id,
      source,
      prompt,
      marks,
      status,
      started_ms,
      finished_ms,
      score_pct
    }
    setHistory((previous) =>
      [summary, ...previous.filter((item) => item.id !== id)]
        .sort((first, second) => second.id - first.id)
        .slice(0, 50)
    )
  }

  const start = (prompt: string, marks: 10 | 15): void => {
    void action(
      async () => show(await api<Attempt>('POST', ATTEMPTS, { prompt, marks })),
      'Practice could not start.'
    )
  }

  const startSaved = (question: Question): void => {
    if (current) return
    void action(
      async () =>
        show(
          await api<Attempt>('POST', `/mains/questions/${question.id}/practice`, {
            revision: question.revision
          })
        ),
      'That saved question could not start timed practice.'
    )
  }

  const save = (answer: string, submit: boolean): void => {
    if (!current) return
    const path = `${ATTEMPTS}/${current.id}/${submit ? 'submit' : 'draft'}`
    void action(async () => {
      await queue(async () => {
        const revision = known.current.get(current.id)?.revision ?? current.revision
        show(await api<Attempt>(submit ? 'POST' : 'PUT', path, { answer, revision }))
      })
      if (!submit) setNotice('Draft saved on this PC.')
    }, 'The answer could not be saved. Your text is still here.')
  }

  const review = (ratings: Record<string, number>, note: string): void => {
    if (!current) return
    void action(async () => {
      show(
        await api<Attempt>('PUT', `${ATTEMPTS}/${current.id}/review`, {
          ratings,
          note,
          revision: current.revision
        })
      )
    }, 'Self-review could not be saved. Your ratings are still here.')
  }

  const remove = (): void => {
    if (!current || !confirmDelete) return
    void action(async () => {
      await queue(async () => {
        await api<null>('DELETE', `${ATTEMPTS}/${current.id}?confirm=yes`)
        known.current.delete(current.id)
      })
      setHistory((previous) => previous.filter(({ id }) => id !== current.id))
      setCurrent(null)
      setConfirmDelete(false)
      setNotice('Practice attempt deleted.')
    }, 'That practice attempt could not be deleted.')
  }

  return (
    <>
      <DailyAnswer
        attemptState={current ? `${current.id}:${current.status}` : `none:${history.length}`}
        disabled={!ready || busy || current?.status === 'draft'}
        onAttempt={(attempt) => {
          setError('')
          show(attempt)
          practiceHeading.current?.focus()
        }}
      />
      <Card>
        <h2 className="text-xl font-semibold" tabIndex={-1} ref={practiceHeading}>
          Timed answer practice
        </h2>
        <p className="mt-1 text-sm text-muted">
          Bring your own question. Manual practice works offline; optional feedback is local and
          opt-in.
        </p>
        {error && (
          <p role="alert" className="mt-3 text-sm">
            {error}
          </p>
        )}
        {error && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            className="mt-2"
            onClick={() => {
              setError('')
              setReady(false)
              setLoadKey((previous) => previous + 1)
            }}
          >
            Reload saved practice
          </Button>
        )}
        {!ready && !error && (
          <p role="status" className="mt-3 text-sm">
            Loading saved practice…
          </p>
        )}
        {ready && !current && <StartPractice busy={busy} onStart={start} />}
        {ready && current && (
          <>
            <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted">
              {current.source === 'question-bank' ? 'Saved bank question' : 'Manual prompt'}
            </p>
            <div className="mt-2">
              <ExamPaper
                ariaLabel="Question paper"
                title="Civil Services (Main) Examination — practice question"
                subtitle={
                  current.bank_details?.paper
                    ? `General Studies — ${PAPER_NAMES[current.bank_details.paper]}`
                    : 'General Studies'
                }
                note={
                  current.source === 'question-bank'
                    ? 'Saved bank question, printed as a paper question — not a complete official paper.'
                    : 'Your own prompt, printed as a paper question — not an official UPSC question.'
                }
                meta={[{ label: 'Maximum Marks', value: String(current.marks) }]}
              >
                <PaperMainsQuestion
                  number={1}
                  prompt={current.prompt}
                  marks={current.marks}
                  answerInWords={`(Answer in ${
                    current.bank_details?.word_limit ??
                    current.target_words ??
                    printedWords(current.marks)
                  } words)`}
                />
              </ExamPaper>
            </div>
            <DirectiveCoach key={`directive-${current.id}`} prompt={current.prompt} />
            {current.outline_source && (
              <p className="mt-1 text-sm text-muted">
                From a saved {current.outline_source.mode} outline · revision{' '}
                {current.outline_source.revision}
              </p>
            )}
            {current.bank_source && (
              <p className="mt-1 text-sm text-muted">
                {current.bank_source.topic} · Saved copy, not an independently verified question
              </p>
            )}
            {current.bank_details && (
              <p className="mt-1 text-sm text-muted">
                {[
                  ORIGIN_NAMES[current.bank_details.origin],
                  current.bank_details.paper && PAPER_NAMES[current.bank_details.paper],
                  current.bank_details.year,
                  current.bank_details.source_number &&
                    `question ${current.bank_details.source_number}`,
                  current.bank_details.word_limit && `word limit ${current.bank_details.word_limit}`
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {current.status === 'draft' ? (
              <>
                <DraftAnswer
                  key={current.id}
                  attempt={current}
                  busy={busy}
                  onSave={save}
                  onAutosave={autosave}
                />
                {autosaveFailed && (
                  <p role="alert" className="mt-2 text-sm">
                    Automatic save failed. Your text is still here; use Save draft to try again.
                  </p>
                )}
              </>
            ) : (
              <>
                <SelfReview key={current.id} attempt={current} busy={busy} onReview={review} />
                <LocalFeedbackPanel
                  key={`${current.id}-${current.revision}`}
                  attempt={current}
                  disabled={busy}
                />
                <EvidencePanel key={`evidence-${current.id}`} attemptId={current.id} />
                <ReferenceComparison
                  key={`comparison-${current.id}-${current.revision}`}
                  attempt={current}
                />
                <TopperDiff key={`topper-${current.id}-${current.revision}`} attempt={current} />
              </>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {current.status === 'submitted' && (
                <Button type="button" disabled={busy} onClick={() => setCurrent(null)}>
                  New practice
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                Delete attempt
              </Button>
            </div>
            {confirmDelete && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line p-3">
                <p className="text-sm font-medium">Delete this attempt and its answer?</p>
                <Button type="button" variant="danger" disabled={busy} onClick={remove}>
                  Confirm delete
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </Button>
              </div>
            )}
          </>
        )}
        {notice && (
          <p role="status" className="mt-3 text-sm">
            {notice}
          </p>
        )}
        {ready && current?.status !== 'draft' && history.length > 0 && (
          <div className="mt-5 border-t border-line pt-3">
            <h3 className="font-semibold">Recent practice</h3>
            <ul className="mt-2 flex flex-col gap-2">
              {history.map(({ id, prompt, status, score_pct }) => (
                <li key={id}>
                  <button
                    type="button"
                    className="w-full rounded-lg border border-line px-3 py-2 text-left text-sm hover:bg-surface-2 disabled:opacity-50"
                    disabled={busy || id === current?.id}
                    onClick={() =>
                      void action(
                        async () => show(await api<Attempt>('GET', `${ATTEMPTS}/${id}`)),
                        'Could not reopen that attempt.'
                      )
                    }
                  >
                    <span className="block truncate">{prompt}</span>
                    <span className="text-muted">
                      {status === 'draft'
                        ? 'Resume draft'
                        : score_pct == null
                          ? 'Submitted · self-review pending'
                          : `Self-review · ${score_pct}%`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      {ready && current?.status !== 'draft' && (
        <Card>
          <ValueBank disabled={busy} />
        </Card>
      )}
      <OutlinePanel
        practiceDisabled={!ready || busy || current?.status === 'draft'}
        onAttempt={(attempt) => {
          setError('')
          show(attempt)
          practiceHeading.current?.focus()
        }}
      />
      <TimedSetPanel
        attemptState={current ? `${current.id}:${current.status}:${current.revision}` : 'none'}
        onAttempt={(attempt) => {
          setError('')
          show(attempt)
          practiceHeading.current?.focus()
        }}
      />
      <QuestionBank practiceDisabled={!ready || busy || current !== null} onPractice={startSaved} />
    </>
  )
}
