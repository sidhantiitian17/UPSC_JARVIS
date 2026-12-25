import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ApiError,
  answerGate,
  createGate,
  getProgress,
  finishGate,
  reportQuestion,
  skipGate,
  type Gate,
  type GateAnswer,
  type GateQuestion,
  type GateResult
} from '../api/client'
import { Button } from '../components/ui/button'
import { WeakFoundation } from '../foundations/weak-foundation'
import { petEvent } from '../lib/pet'
import { SessionFlashcardsPanel } from './session-flashcards-panel'
import { DueSupplementsPanel } from './due-supplements-panel'
import { ApplicationPanel, useApplicationPart } from './application-part'

export type GateClose = { openPage?: { documentId: number; page: number } } | undefined
type Props = { sessionId: number; documentId: number; onClose: (r?: GateClose) => void }
type Phase =
  | 'loading'
  | 'error'
  | 'choose'
  | 'confidence'
  | 'submitting'
  | 'feedback'
  | 'ready-to-score'
  | 'application'
  | 'finishing'
  | 'result'
  | 'skipped'
type Confidence = 'G' | 'A' | 'R'

const CONFIDENCE: { key: Confidence; label: string; hint: string; tone: string }[] = [
  { key: 'G', label: 'Green', hint: 'sure', tone: 'border-success text-success' },
  { key: 'A', label: 'Amber', hint: '50-50', tone: 'border-warning text-warning' },
  { key: 'R', label: 'Red', hint: 'guess', tone: 'border-danger text-danger' }
]

function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const d = (e.body as { detail?: unknown } | null)?.detail
    if (typeof d === 'string') return d
  }
  return 'Something went wrong. Is the local service running?'
}

export function GateView({ sessionId, documentId, onClose }: Props): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('loading')
  const [gate, setGate] = useState<Gate | null>(null)
  const [questions, setQuestions] = useState<GateQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [resumedCount, setResumedCount] = useState(0)
  const [chosen, setChosen] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<GateAnswer | null>(null)
  const [result, setResult] = useState<GateResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmSkip, setConfirmSkip] = useState(false)
  const [freeSkip, setFreeSkip] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const confirmation = useRef<HTMLDivElement>(null)
  const shownAt = useRef(0)
  const scoring = useRef(false)
  const levelBefore = useRef<number | null>(null)
  const application = useApplicationPart(sessionId, (gate?.mix?.application_target ?? 0) > 0)
  const [applicationSeen, setApplicationSeen] = useState(false)

  const current = questions[index]
  // Legacy local services may omit document_id. Never substitute this session's book.
  const restudy =
    result?.restudy.filter((r) => Number.isSafeInteger(r.document_id) && r.document_id > 0) ?? []

  useEffect(() => {
    let alive = true
    getProgress()
      .then((g) => (levelBefore.current = g.level))
      .catch(() => undefined)
    createGate(sessionId)
      .then((g) => {
        if (!alive) return
        setGate(g)
        const answered = new Set(g.answered_question_ids ?? [])
        const unanswered = g.questions.filter((q) => !answered.has(q.id))
        setQuestions(unanswered)
        setResumedCount(g.questions.length - unanswered.length)
        setIndex(0)
        shownAt.current = Date.now()
        if (g.practice_only_reason === 'legacy_saved_attempts') {
          setQuestions([])
          setPhase('ready-to-score')
        } else if (unanswered.length) {
          setPhase('choose')
        } else if (g.questions.length || g.practice_only_reason === 'changed_evidence') {
          setPhase('ready-to-score')
        } else {
          setError('No questions are left in this gate.')
          setPhase('error')
        }
      })
      .catch((e) => {
        if (!alive) return
        setError(errorText(e))
        setPhase('error')
      })
    return () => {
      alive = false
    }
  }, [sessionId])

  const pick = useCallback((i: number) => {
    setChosen(i)
    setPhase('confidence')
  }, [])

  const submit = useCallback(
    async (confidence: Confidence) => {
      if (!current || chosen === null) return
      setPhase('submitting')
      try {
        setFeedback(
          await answerGate(sessionId, current.id, chosen, confidence, Date.now() - shownAt.current)
        )
        setPhase('feedback')
      } catch (e) {
        setError(errorText(e))
        setPhase('error')
      }
    },
    [current, chosen, sessionId]
  )

  const finish = useCallback(async () => {
    if (scoring.current) return
    scoring.current = true
    setPhase('finishing')
    try {
      const res = await finishGate(sessionId)
      setResult(res)
      setPhase('result')
      if (
        res.evidence_status !== 'source_text_checked' ||
        res.source_proof_status !== 'content_bound'
      )
        return
      petEvent(res.passed ? 'gate_pass' : 'gate_not_passed', { retentionPct: res.retention_pct })
      if (res.passed && levelBefore.current !== null) {
        getProgress()
          .then((g) => {
            if (levelBefore.current !== null && g.level > levelBefore.current)
              petEvent('level_up', { level: g.level })
          })
          .catch(() => undefined)
      }
    } catch (e) {
      setError(errorText(e))
      setPhase('error')
    } finally {
      scoring.current = false
    }
  }, [sessionId])

  const next = useCallback(() => {
    setChosen(null)
    setFeedback(null)
    if (index + 1 >= questions.length) {
      if (application?.state === 'ready' && application.questions.some((q) => !q.answer)) {
        setApplicationSeen(true)
        setPhase('application')
      } else {
        void finish()
      }
      return
    }
    setIndex(index + 1)
    shownAt.current = Date.now()
    setPhase('choose')
  }, [index, questions.length, finish, application])

  useLayoutEffect(() => {
    const scope = confirmSkip ? confirmation.current : dialog.current
    if (!scope) return
    const keepFocus = (): void => {
      const active = document.activeElement
      if (
        !scope.contains(active) ||
        (active instanceof HTMLElement && active.matches(':disabled'))
      ) {
        scope.focus()
      }
    }
    keepFocus()
    document.addEventListener('focusin', keepFocus)
    return () => document.removeEventListener('focusin', keepFocus)
  }, [phase, index, confirmSkip])

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    // Native default activation remains available within the dialog, but no
    // keystroke bubbles into background timers, review shortcuts or the shell.
    e.stopPropagation()
    if (e.defaultPrevented) return
    const scope = confirmSkip ? confirmation.current : dialog.current
    if (!scope) return
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const eligible = Array.from(
        scope.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]')
      ).filter(
        (node) =>
          node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[inert], [hidden]')
      )
      // A native radio group is a single Tab stop (the checked radio, or
      // first enabled radio when none is selected), not one stop per option.
      const controls = eligible.filter((node) => {
        if (!(node instanceof HTMLInputElement) || node.type !== 'radio' || !node.name) return true
        const group = eligible.filter(
          (n): n is HTMLInputElement =>
            n instanceof HTMLInputElement &&
            n.type === 'radio' &&
            n.name === node.name &&
            n.form === node.form
        )
        return node === (group.find((n) => n.checked) ?? group[0])
      })
      const first = controls[0]
      const last = controls.at(-1)
      const active = document.activeElement
      if (!first || !last) {
        e.preventDefault()
        scope.focus()
      } else if (
        !controls.includes(active as HTMLElement) ||
        (e.shiftKey ? active === first : active === last)
      ) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
      return
    }
    if (
      confirmSkip ||
      e.repeat ||
      e.nativeEvent.isComposing ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey
    )
      return
    const target = e.target instanceof Element ? e.target : null
    if (
      !target ||
      !scope.contains(target) ||
      target.closest('[data-gate-supplement]') ||
      target.closest(
        'textarea, select, input:not([type="radio"]), [contenteditable]:not([contenteditable="false"])'
      )
    )
      return
    if ((phase === 'choose' || phase === 'confidence') && /^[1-4]$/.test(e.key)) {
      e.preventDefault()
      pick(Number(e.key) - 1)
    } else if (phase === 'confidence') {
      const c = CONFIDENCE.find((x) => x.key.toLowerCase() === e.key.toLowerCase())
      if (c) {
        e.preventDefault()
        void submit(c.key)
      }
    } else if (
      phase === 'feedback' &&
      (e.key === 'Enter' || e.key === ' ') &&
      !target.closest('button, a[href], input')
    ) {
      e.preventDefault()
      next()
    }
  }

  const report = async (): Promise<void> => {
    if (!current) return
    try {
      const { gate_effect } = await reportQuestion(current.id)
      const rest = questions.filter((q) => q.id !== current.id)
      setQuestions(rest)
      setGate((previous) =>
        previous
          ? gate_effect === 'rescored'
            ? { ...previous, reported_removed: 1 }
            : {
                ...previous,
                reported_removed: 0,
                short_range: rest.length + resumedCount < 10,
                practice_only_reason: 'changed_evidence'
              }
          : previous
      )
      setChosen(null)
      setFeedback(null)
      if (index === rest.length) {
        setPhase('ready-to-score')
      } else {
        shownAt.current = Date.now()
        setPhase('choose')
      }
    } catch (e) {
      setError(errorText(e))
      setPhase('error')
    }
  }

  // The gate could not be built at all, so leaving it is free (no double-gate penalty).
  const skipUnbuilt = async (): Promise<void> => {
    try {
      setResult(await skipGate(sessionId, false))
      setFreeSkip(true)
      setPhase('skipped')
    } catch (e) {
      setError(errorText(e))
    }
  }

  const skip = async (): Promise<void> => {
    setConfirmSkip(false)
    try {
      const withoutPenalty =
        gate?.short_range === true || gate?.practice_only_reason === 'changed_evidence'
      setResult(await skipGate(sessionId, !withoutPenalty))
      setFreeSkip(withoutPenalty)
      setPhase('skipped')
    } catch (e) {
      setError(errorText(e))
      setPhase('error')
    }
  }

  const answering =
    phase === 'choose' || phase === 'confidence' || phase === 'submitting' || phase === 'feedback'
  const legacyPractice = gate?.practice_only_reason === 'legacy_saved_attempts'
  const changedEvidence = gate?.practice_only_reason === 'changed_evidence'
  const practiceResult =
    result?.evidence_status === 'practice_short' ||
    result?.evidence_status === 'practice_legacy' ||
    result?.evidence_status === 'practice_invalidated'
  const priorProof =
    result?.evidence_status === 'source_text_checked' &&
    result?.source_proof_status !== 'content_bound'
  const historicalResult =
    priorProof || result?.evidence_status === 'legacy_unchecked' || result?.evidence_status == null

  return (
    <div
      ref={dialog}
      tabIndex={-1}
      onKeyDown={onKey}
      role="dialog"
      aria-modal="true"
      aria-label="Recall gate"
      className="study-gate-overlay fixed inset-0 z-50 flex flex-col overflow-auto bg-app-bg p-8"
    >
      <div inert={confirmSkip} className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Recall gate</h1>
          {answering && current && (
            <span className="text-sm text-muted">
              Question {resumedCount + index + 1} of {resumedCount + questions.length}
            </span>
          )}
        </header>

        {phase === 'loading' && <p role="status">Building your recall questions…</p>}

        {answering && resumedCount > 0 && (
          <p className="text-sm text-muted">
            {resumedCount}{' '}
            {resumedCount === 1
              ? 'previously submitted answer stays saved.'
              : 'previously submitted answers stay saved.'}
          </p>
        )}

        {phase === 'ready-to-score' && (
          <section aria-label="Saved gate answers" className="flex flex-col items-start gap-3">
            <p>
              {legacyPractice
                ? 'Your saved answers are kept, but the original answer keys were not source checked. Finish this session as practice without grading more answers.'
                : changedEvidence
                  ? 'The original question set changed. Saved answers remain, but this can only finish as practice.'
                  : 'All remaining questions have saved answers. Scoring uses those answers as submitted.'}
            </p>
            <Button variant="primary" onClick={() => void finish()}>
              {legacyPractice || changedEvidence ? 'Finish saved practice' : 'Score saved answers'}
            </Button>
          </section>
        )}

        {phase === 'error' && (
          <div className="flex flex-col items-start gap-3">
            <div role="alert" className="rounded-lg border border-danger p-3 text-danger">
              {error}
            </div>
            <div className="flex gap-2">
              {(!gate || (gate.short_range && !questions.length)) && (
                <Button onClick={() => void skipUnbuilt()}>Skip this gate</Button>
              )}
              <Button onClick={() => onClose()}>Close</Button>
            </div>
          </div>
        )}

        {gate?.mix && answering && (
          <ul aria-label="How this check counts" className="text-sm text-muted">
            <li>
              {resumedCount + questions.length} questions from the pages you just read: scored, pass
              mark 70%.
            </li>
            <li>
              Up to {gate.mix.due_target} related due cards: optional, count only for spaced review.
            </li>
            <li>
              {gate.mix.application_target} application{' '}
              {gate.mix.application_target === 1 ? 'question' : 'questions'} at the end: practice,
              not scored.
            </li>
          </ul>
        )}
        {gate?.reported_removed === 1 && !changedEvidence && answering && (
          <p className="text-sm text-muted">
            The reported question is left out and the rest is still scored. Reporting another one
            makes this gate practice only.
          </p>
        )}
        {gate?.fallback_used && answering && (
          <p className="rounded-lg border border-warning p-2 text-sm text-warning">
            This quiz includes questions built offline from source-text blanks, without sending
            study text to online providers. It checks recall of the text, not factual or conceptual
            mastery.
          </p>
        )}
        {changedEvidence && answering && (
          <p className="text-sm text-muted">
            The original question set changed. The remaining questions are practice only.
          </p>
        )}
        {gate?.short_range && !changedEvidence && answering && (
          <p className="text-sm text-muted">
            Fewer than 10 source-checked questions are available. You can practice, but this quiz
            will not earn XP, coverage or review cards.
          </p>
        )}

        {answering && current && (
          <section aria-label="Question" className="flex flex-col gap-4">
            <p className="text-xl">{current.stem}</p>
            {current.interleaved && (
              <p className="text-xs text-muted">Review question from earlier reading</p>
            )}
            <div role="radiogroup" aria-label="Options" className="flex flex-col gap-2">
              {current.options.map((opt, i) => (
                <label
                  key={i}
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line p-3 has-[:checked]:border-info"
                >
                  <input
                    type="radio"
                    name="option"
                    checked={chosen === i}
                    disabled={phase === 'submitting' || phase === 'feedback'}
                    onChange={() => pick(i)}
                    aria-label={opt}
                  />
                  <span className="text-muted">{i + 1}</span>
                  <span>{opt}</span>
                </label>
              ))}
            </div>

            {phase === 'confidence' && (
              <div role="group" aria-label="How sure are you?" className="flex items-center gap-2">
                <span className="text-sm text-muted">How sure are you?</span>
                {CONFIDENCE.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-label={`${c.label}: ${c.hint}`}
                    onClick={() => void submit(c.key)}
                    className={`min-h-10 rounded-lg border px-4 font-semibold ${c.tone}`}
                  >
                    {c.key}
                    <span className="ml-2 text-xs font-normal">{c.hint}</span>
                  </button>
                ))}
              </div>
            )}

            {phase === 'feedback' && feedback && (
              <div className="flex flex-col gap-3 rounded-lg border border-line p-4">
                <p data-testid="verdict" className="font-semibold">
                  {feedback.correct
                    ? '✓ Correct'
                    : `✕ Incorrect. Correct answer: ${current.options[feedback.answer_index]}`}
                </p>
                {feedback.explanation && <p>{feedback.explanation}</p>}
                {feedback.chunk_id != null &&
                feedback.page != null &&
                feedback.ordinal != null &&
                feedback.source_quote ? (
                  <blockquote className="border-l-2 border-line pl-3 text-sm text-muted">
                    “{feedback.source_quote}”
                    <footer>
                      Source: page {feedback.page}, paragraph {feedback.ordinal + 1}
                    </footer>
                  </blockquote>
                ) : (
                  <p className="text-sm text-muted">Source page unavailable.</p>
                )}
                {gate?.composition_version === 'current-source-v2' && !current.interleaved && (
                  <DueSupplementsPanel key={`${sessionId}:${current.id}`} sessionId={sessionId} />
                )}
                <Button variant="primary" onClick={next}>
                  {index + 1 >= questions.length ? 'See result' : 'Next question'}
                </Button>
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <Button disabled={phase === 'submitting'} onClick={() => void report()}>
                Report bad question
              </Button>
              {phase !== 'feedback' && (
                <Button onClick={() => setConfirmSkip(true)}>Emergency skip</Button>
              )}
            </div>
            {phase === 'feedback' && feedback && !feedback.correct && (
              <p className="text-xs text-muted">
                A report now leaves this question out, but its saved answer still counts when the
                pass is decided.
              </p>
            )}
          </section>
        )}

        {phase === 'application' && application && (
          <>
            <ApplicationPanel part={application} />
            <Button variant="primary" onClick={() => void finish()}>
              See scored result
            </Button>
          </>
        )}

        {phase === 'finishing' && <p role="status">Scoring…</p>}

        {phase === 'result' && result && (
          <section
            aria-label="Gate result"
            className="flex flex-col gap-4 rounded-card border border-line p-6"
          >
            {result.vault_warning && (
              <p role="status" className="text-warning">
                {result.vault_warning}
              </p>
            )}
            {practiceResult ? (
              <>
                <h2 className="text-xl font-semibold">
                  {result.evidence_status === 'practice_legacy'
                    ? 'Saved practice'
                    : 'Practice only'}
                </h2>
                <p>
                  {result.evidence_status === 'practice_legacy'
                    ? `${result.total} saved answers kept without regrading.`
                    : result.evidence_status === 'practice_invalidated'
                      ? 'The original question set changed. Your saved answers do not earn a scored result.'
                      : `${result.correct} of ${result.total} source-text questions correct. At least 10 are needed for a scored check.`}
                </p>
                <p>No new XP, coverage or review cards.</p>
              </>
            ) : historicalResult ? (
              <>
                <h2 className="text-xl font-semibold">Historical result</h2>
                <p>
                  {priorProof
                    ? 'This result was recorded before full question fingerprints. Its outcome and XP are preserved, not newly verified.'
                    : 'This quiz predates source-checked recall. Its recorded outcome and XP are preserved, not newly verified.'}
                </p>
                <p>
                  {result.correct} of {result.total} recorded correct · {result.xp} previously
                  recorded XP
                </p>
              </>
            ) : (
              <>
                <p className="text-4xl font-semibold">{result.retention_pct}%</p>
                <p className="text-sm text-muted">
                  source-text recall · {result.correct} of {result.total} correct · pass mark{' '}
                  {result.pass_mark}%
                </p>
                <h2 className="text-xl font-semibold">{result.passed ? 'Passed' : 'Not passed'}</h2>
                {result.score_note && (
                  <p>
                    {result.score_note === 'reported_left_out'
                      ? 'One reported question was left out of this score.'
                      : 'The reported question was left out of this score, but it was answered wrong before the report. Counting that answer, the pass mark is not reached.'}
                  </p>
                )}
                {result.passed ? (
                  <>
                    <p>+{result.xp} XP for source-text recall.</p>
                    {result.nodes.length > 0 && (
                      <div>
                        <p className="text-sm text-muted">Coverage added for:</p>
                        <ul className="mt-1 flex flex-wrap gap-1">
                          {result.nodes.map((n) => (
                            <li key={n.id} className="rounded border border-line px-1.5 text-sm">
                              {n.title}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p>Coverage did not increase.</p>
                    {restudy.length > 0 ? (
                      <>
                        <p>Revisit these source pages, then try again:</p>
                        <ul className="flex flex-col gap-3">
                          {restudy.map((r) => (
                            <li
                              key={r.chunk_id}
                              className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-line p-3"
                            >
                              <div>
                                <span className="font-semibold">
                                  {r.book} · page {r.page}, paragraph {r.ordinal + 1}
                                </span>
                                <p className="text-sm text-muted">“{r.quote}”</p>
                              </div>
                              <Button
                                aria-label={`Review page ${r.page} in ${r.book}`}
                                onClick={() =>
                                  onClose({ openPage: { documentId: r.document_id, page: r.page } })
                                }
                              >
                                {r.document_id === documentId
                                  ? 'Open in reader'
                                  : 'Open source book'}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <p className="text-sm text-muted">
                        No source pages are available for restudy.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
            {!historicalResult &&
              result.evidence_status !== 'practice_legacy' &&
              result.correct < result.total && (
                <WeakFoundation
                  source="gate"
                  id={sessionId}
                  onOpenPage={(openPage) => onClose({ openPage })}
                />
              )}
            {application && !applicationSeen && <ApplicationPanel part={application} />}
            <SessionFlashcardsPanel key={sessionId} sessionId={sessionId} />
            <Button variant="primary" onClick={() => onClose()}>
              Done
            </Button>
          </section>
        )}

        {phase === 'skipped' && (
          <section
            aria-label="Gate skipped"
            className="flex flex-col items-start gap-3 rounded-card border border-line p-6"
          >
            <h2 className="text-xl font-semibold">Gate skipped</h2>
            {result?.vault_warning && (
              <p role="status" className="text-warning">
                {result.vault_warning}
              </p>
            )}
            <p>
              {freeSkip
                ? 'No coverage or XP was awarded. There is no penalty when the questions are not eligible for a scored check.'
                : 'No coverage or XP was awarded, and tomorrow\u2019s gate will have double the questions.'}
            </p>
            <Button variant="primary" onClick={() => onClose()}>
              Close
            </Button>
          </section>
        )}
      </div>

      {confirmSkip && (
        <div
          ref={confirmation}
          tabIndex={-1}
          role="alertdialog"
          aria-modal="true"
          aria-label="Confirm emergency skip"
          className="study-confirm-overlay fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-6"
        >
          <div className="study-confirm-content flex max-w-md flex-col gap-4 rounded-card bg-surface p-6">
            <p>
              {gate?.short_range || changedEvidence
                ? 'Skip this practice gate? No coverage or XP is awarded and there is no penalty.'
                : 'Skip this gate? No coverage or XP is awarded, and tomorrow’s gate will have double the questions.'}
            </p>
            <div className="study-confirm-actions flex gap-2">
              <Button variant="primary" onClick={() => void skip()}>
                Skip anyway
              </Button>
              <Button onClick={() => setConfirmSkip(false)}>Keep going</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
