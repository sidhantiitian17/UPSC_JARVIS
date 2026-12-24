import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { InterviewQuestionSpeech } from './interview-question-speech'
import {
  ANSWER_LIMIT,
  MAX_TURNS,
  SIGNALS,
  advanceSession,
  duplicateQuestion,
  expectedNextTopic,
  localQuestion,
  startSession,
  validAnswer,
  validContext,
  type Context,
  type Question,
  type Session,
  type SignalKind
} from './adaptive-panel-model'
const labels: Record<SignalKind, string> = {
  checked_study: 'Checked study',
  pyq_mistakes: 'PYQ mistakes',
  due_reviews: 'Due review cards (current queue)',
  mains_submissions: 'Mains submissions',
  reviewed_ca:
    'Owner-marked reviewed CA headlines (retained reading window; not quiz/article accuracy)'
}
const roles = ['chair', 'policy', 'ethics', 'subject', 'experience'] as const
type Role = (typeof roles)[number]
type ModelAngle = 'general' | 'policy' | 'judgment' | 'ethics' | 'experience'
type Route = {
  status: 'ready' | 'not_connected'
  provider: 'owner-local' | null
  revision: string | null
  endpoint: string | null
  model: string | null
}
type Send = {
  turn_id: string
  session_id: string
  revision: number
  route_revision: string
  context_revision: string
  approved: true
  topic_id: string | null
  angle: ModelAngle
  current_question: string
  current_answer: string
  history: { question: string; answer: string }[]
}
type Receipt = {
  status: 'question'
  turn_id: string
  session_id: string
  revision: number
  route_revision: string
  context_revision: string
  panel_role: Role
  question: string
  topic_id: string | null
  follow_up_of: number | null
}
const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v)
const id = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
const field = 'mt-1 w-full rounded border border-line bg-surface p-2 text-sm'
function readyRoute(
  x: Route | null
): x is Route & { revision: string; endpoint: string; model: string } {
  return (
    !!x &&
    x.status === 'ready' &&
    x.provider === 'owner-local' &&
    hex(x.revision) &&
    typeof x.endpoint === 'string' &&
    x.endpoint.length > 0 &&
    x.endpoint.length <= 500 &&
    typeof x.model === 'string' &&
    x.model.length > 0 &&
    x.model.length <= 200
  )
}
function validRoute(x: Route): boolean {
  return (
    readyRoute(x) ||
    (!!x &&
      x.status === 'not_connected' &&
      x.provider === null &&
      x.revision === null &&
      x.endpoint === null &&
      x.model === null)
  )
}
function roleAngle(question: Question | null): ModelAngle {
  switch (question?.angle) {
    case 'example':
      return 'experience'
    case 'counterargument':
    case 'tradeoff':
      return 'ethics'
    case 'evidence':
    case 'uncertainty':
      return 'judgment'
    case 'implementation':
    case 'measurement':
    case 'comparison':
      return 'policy'
    default:
      return 'general'
  }
}
function acceptReceipt(receipt: Receipt, body: Send, session: Session): Question | null {
  if (
    !receipt ||
    receipt.status !== 'question' ||
    receipt.turn_id !== body.turn_id ||
    receipt.session_id !== body.session_id ||
    receipt.revision !== body.revision ||
    receipt.route_revision !== body.route_revision ||
    receipt.context_revision !== body.context_revision ||
    receipt.topic_id !== body.topic_id ||
    !roles.includes(receipt.panel_role) ||
    typeof receipt.question !== 'string' ||
    !receipt.question.trim() ||
    Array.from(receipt.question).length > 500 ||
    /\p{C}/u.test(receipt.question) ||
    duplicateQuestion(session, receipt.question) ||
    (receipt.follow_up_of !== null &&
      (!Number.isSafeInteger(receipt.follow_up_of) ||
        receipt.follow_up_of < 0 ||
        receipt.follow_up_of > body.history.length))
  )
    return null
  return {
    topic: expectedNextTopic(session),
    angle: 'provider',
    text: receipt.question.trim(),
    origin: 'model',
    role: receipt.panel_role
  }
}
export function AdaptiveInterviewPanel(): React.JSX.Element {
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <p className="text-sm text-muted">
        Private interview panel cleared pending privacy verification.
      </p>
    )
  return <AdaptiveCurrent key={privacyRevision} />
}
function AdaptiveCurrent(): React.JSX.Element {
  const [context, setContext] = useState<Context | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [general, setGeneral] = useState(false)
  const [route, setRoute] = useState<Route | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [answer, setAnswer] = useState('')
  const [consent, setConsent] = useState(false)
  const [sendPreview, setSendPreview] = useState(false)
  const [pending, setPending] = useState(false)
  const [requestKind, setRequestKind] = useState<'context' | 'route' | 'model' | null>(null)
  const [cancelled, setCancelled] = useState(false)
  const [message, setMessage] = useState('')
  const seq = useRef(0),
    lock = useRef(false),
    live = useRef(true)
  const questionRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    live.current = true
    // This is a request-generation cell, not a DOM ref. Retire every
    // outstanding receipt on cleanup, including a StrictMode cycle.
    const requestSequence = seq
    return () => {
      live.current = false
      requestSequence.current++
    }
  }, [])
  const activeQuestion = session?.current
  useEffect(() => {
    if (activeQuestion) questionRef.current?.focus()
  }, [activeQuestion])
  async function run(
    kind: 'context' | 'route' | 'model',
    action: (alive: () => boolean) => Promise<void>
  ): Promise<void> {
    if (lock.current) return
    lock.current = true
    const rid = ++seq.current,
      alive = (): boolean => live.current && seq.current === rid
    setPending(true)
    setRequestKind(kind)
    setCancelled(false)
    setMessage('')
    try {
      await action(alive)
    } catch {
      if (alive()) {
        setConsent(false)
        setMessage(
          kind === 'model'
            ? 'Model answer unavailable or refused. Your answer is still a draft. Retry explicitly, or choose the scripted panel.'
            : 'Could not check this local configuration. You can still choose general scripted practice.'
        )
      }
    } finally {
      lock.current = false
      if (live.current) {
        setPending(false)
        setRequestKind(null)
        setCancelled(false)
      }
    }
  }
  function clear(): void {
    seq.current++
    setSession(null)
    setAnswer('')
    setConsent(false)
    setSendPreview(false)
    setSelected([])
    setGeneral(false)
    setContext(null)
    setRoute(null)
    setMessage('')
    if (lock.current) setCancelled(true)
  }
  const valid = validAnswer(answer)
  const localNext = session && valid ? localQuestion(session, answer) : null
  const canAnswer = !!session && !session.finished && !!session.current && valid && !pending
  const ending = session?.turns.length === MAX_TURNS - 1
  const canModel =
    canAnswer && !ending && readyRoute(route) && !!session?.contextRevision && !!localNext
  const history =
    session?.turns.slice(-4).map((t) => ({ question: t.question.text, answer: t.answer })) ?? []
  const nextTopic = session ? expectedNextTopic(session) : null
  function submitOffline(): void {
    if (!session || !canAnswer) return
    const next = advanceSession(session, answer, session.revision, localNext)
    if (!next) {
      setMessage('Could not advance this session. No answer submitted.')
      return
    }
    setSession(next)
    setAnswer('')
    setConsent(false)
    setSendPreview(false)
    setMessage('')
  }
  function sendModel(): void {
    if (
      !session ||
      !session.current ||
      !canModel ||
      !consent ||
      !readyRoute(route) ||
      !session.contextRevision
    )
      return
    const snapshot = session
    const contextRevision = session.contextRevision
    const currentQuestion = session.current.text
    const body: Send = {
      turn_id: id(),
      session_id: snapshot.id,
      revision: snapshot.revision,
      route_revision: route.revision,
      context_revision: contextRevision,
      approved: true,
      topic_id: nextTopic?.id ?? null,
      angle: roleAngle(localNext),
      current_question: currentQuestion,
      current_answer: answer.trim(),
      history
    }
    setConsent(false)
    setSendPreview(false)
    void run('model', async (alive) => {
      const receipt = await api<Receipt>('POST', '/interview/turn', body)
      if (!alive()) return
      const question = acceptReceipt(receipt, body, snapshot)
      const updated =
        question && advanceSession(snapshot, body.current_answer, snapshot.revision, question)
      if (!updated) throw Error('Invalid model receipt')
      setSession(updated)
      setAnswer('')
      setMessage('')
    })
  }
  return (
    <Card role="region" aria-label="Adaptive interview panel" className="space-y-4 min-w-0">
      <div>
        <h2 className="text-lg font-semibold">Adaptive two-way interview panel</h2>
        <p className="text-sm text-muted">
          Up to ten question-and-answer turns. Scripted follow-ups respond to answer phrasing
          (examples, evidence and counterarguments), not semantic accuracy. Original practice, not
          an actual UPSC panel or a score. Drafts and transcript are not saved.
        </p>
      </div>
      {!session && (
        <>
          <Button
            disabled={pending}
            onClick={() =>
              void run('context', async (alive) => {
                setContext(null)
                setSelected([])
                const value = await api<Context>('GET', '/interview/context')
                if (!validContext(value)) throw Error('Invalid local topic context')
                if (alive()) {
                  setContext(value)
                  setSelected([])
                  setGeneral(false)
                }
              })
            }
          >
            Load recent study signals
          </Button>
          {context && (
            <div className="space-y-2 border border-line rounded p-3">
              <p className="text-xs text-muted">
                Local candidate records: recent 28-day study, mistakes and submissions; due reviews
                use the current queue. CA candidates are owner-marked reviews from the retained
                reading window; only exact current-edition link/receipt matches within 28 days map
                to topics. They are not article truth or quiz accuracy. Signals count distinct
                source identities, can overlap across topics, and are not proof of mastery or
                correctness.
              </p>
              {!context.roster_available && (
                <p>Current reviewed roster is unavailable. Use general practice only.</p>
              )}
              {context.topics.map((t) => (
                <label key={t.id} className="flex gap-2 items-start text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(t.id)}
                    disabled={
                      pending || general || (!selected.includes(t.id) && selected.length >= 3)
                    }
                    onChange={(e) =>
                      setSelected((old) =>
                        e.target.checked ? [...old, t.id] : old.filter((i) => i !== t.id)
                      )
                    }
                  />
                  <span>
                    <strong>{t.title}</strong>
                    <br />
                    {t.signals.map((s) => `${labels[s.kind]}: ${s.count}`).join(' · ')}
                  </span>
                </label>
              ))}
              {context.omitted_topics > 0 && (
                <p className="text-xs text-muted">
                  {context.omitted_topics} additional topics omitted from the bounded list.
                </p>
              )}
              {context.topics.length === 0 && (
                <p>No mapped study signals available for this snapshot.</p>
              )}
              <details>
                <summary className="text-xs">Evidence mapping denominators</summary>
                <ul className="text-xs">
                  {SIGNALS.map((kind) => {
                    const e = context.evidence.find((x) => x.kind === kind)!
                    return (
                      <li key={kind}>
                        {labels[kind]}: {e.mapped}/{e.observed} mapped, {e.unmapped} unmapped
                      </li>
                    )
                  })}
                </ul>
              </details>
            </div>
          )}
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={general}
              disabled={pending}
              onChange={(e) => {
                setGeneral(e.target.checked)
                if (e.target.checked) setSelected([])
              }}
            />{' '}
            General local practice, without tracked topic personalization
          </label>
          <p className="text-xs text-muted">
            Choose up to three recorded topics, rotated every three questions, or explicitly select
            general practice.
          </p>
          <Button
            variant="primary"
            disabled={pending || (!general && selected.length === 0)}
            onClick={() => {
              const created = startSession(id(), context, general ? [] : selected)
              if (created) {
                setSession(created)
                setMessage('')
              } else setMessage('Choose a valid current study topic or general practice.')
            }}
          >
            Start adaptive panel
          </Button>
        </>
      )}
      {session && (
        <>
          <p className="text-xs text-muted">
            {session.topics.length
              ? 'Owner-selected topic practice'
              : 'General practice, no tracked personalization'}{' '}
            · {session.turns.length}/{MAX_TURNS} submitted answers
          </p>
          {session.turns.length > 0 && (
            <ol aria-label="Private interview transcript" className="space-y-2">
              {session.turns.map((turn, i) => (
                <li key={i} className="rounded border border-line p-3 text-sm">
                  <p className="font-medium">
                    {i + 1}.{' '}
                    {turn.question.origin === 'scripted'
                      ? 'Scripted panel'
                      : 'Model panel: ' + turn.question.role}{' '}
                    {turn.question.topic ? ' · ' + turn.question.topic.title : ''}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words">{turn.question.text}</p>
                  <p className="mt-2 text-muted">Your submitted answer</p>
                  <p className="whitespace-pre-wrap break-words">{turn.answer}</p>
                </li>
              ))}
            </ol>
          )}
          {session.finished ? (
            <p role="status">
              Practice complete. Review your private transcript; no grade or credit assigned.
            </p>
          ) : (
            session.current && (
              <>
                <section className="border-l-4 border-accent pl-3 space-y-2">
                  <h3 ref={questionRef} tabIndex={-1} className="font-semibold">
                    Question {session.turns.length + 1} of {MAX_TURNS}
                  </h3>
                  <p className="text-xs text-muted">
                    {session.current.origin === 'scripted'
                      ? 'Offline scripted panel'
                      : 'Configured model panel (role: ' + session.current.role + ')'}
                    {session.current.topic ? ' · ' + session.current.topic.title : ''}
                  </p>
                  <p className="font-serif text-xl whitespace-pre-wrap break-words">
                    {session.current.text}
                  </p>
                  {!pending && (
                    <InterviewQuestionSpeech
                      text={session.current.text}
                      turnId={`${session.id}:${session.revision}`}
                    />
                  )}
                  <label className="block text-sm">
                    Your private panel answer
                    <textarea
                      rows={5}
                      className={field}
                      maxLength={ANSWER_LIMIT}
                      autoComplete="off"
                      spellCheck={false}
                      value={answer}
                      disabled={pending}
                      onChange={(e) => {
                        setAnswer(e.target.value)
                        setConsent(false)
                        setMessage('')
                      }}
                    />
                  </label>
                  <p className="text-xs text-muted">
                    Typed answer only. Omit personal contact details, URLs and identifier numbers;
                    this cannot detect every kind of private information. Optional question speech
                    uses a separately approved configured route; microphone input is not connected.
                  </p>
                  <Button variant="primary" disabled={!canAnswer} onClick={submitOffline}>
                    {ending ? 'Submit final answer (local)' : 'Submit & continue scripted panel'}
                  </Button>
                </section>
                {!ending && (
                  <section className="rounded border border-line p-3 space-y-2">
                    <h3 className="font-semibold text-sm">Optional model-generated follow-up</h3>
                    <Button
                      disabled={pending}
                      onClick={() =>
                        void run('route', async (alive) => {
                          setRoute(null)
                          setConsent(false)
                          setSendPreview(false)
                          const fresh = await api<Route>('GET', '/interview/route')
                          if (!validRoute(fresh)) throw Error('Invalid route')
                          if (alive()) {
                            setRoute(fresh)
                            setConsent(false)
                            setSendPreview(false)
                          }
                        })
                      }
                    >
                      Check configured panel model
                    </Button>
                    {route?.status === 'not_connected' && (
                      <p className="text-sm text-muted">
                        Not connected. No model request will be sent; choose scripted practice
                        explicitly.
                      </p>
                    )}
                    {readyRoute(route) && (
                      <>
                        <p className="text-xs break-all">
                          Configured model: {route.model} · endpoint: {route.endpoint}.
                          Configuration does not prove the model is reachable. A local router may
                          forward externally.
                        </p>
                        {!session.contextRevision && (
                          <p className="text-xs text-muted">
                            No current context receipt. Restart and load the local study context
                            before using this provider, even for general practice.
                          </p>
                        )}
                        <Button
                          disabled={pending || !canModel}
                          aria-expanded={sendPreview}
                          onClick={() => {
                            setSendPreview(!sendPreview)
                            setConsent(false)
                          }}
                        >
                          Review exact next model request
                        </Button>
                        {sendPreview && (
                          <>
                            <p className="text-xs">
                              The model receives the selected topic label, ID and signal counts (or
                              null for general practice), follow-up angle, current question and
                              answer, and {history.length} most recent submitted Q&A pairs. Route
                              and context revisions authorize the local request but are not sent to
                              the model. The configured local provider may forward this material
                              elsewhere. No raw PDFs or notes are retrieved. Owner-entered topic
                              labels and answers may contain sensitive information; review all
                              disclosed fields before sending.
                            </p>
                            <section
                              aria-label="Exact next model topic and angle"
                              className="rounded border border-line p-2 text-xs space-y-1"
                            >
                              <p>
                                <strong>Topic ID:</strong> {nextTopic?.id ?? 'null (general)'}
                              </p>
                              <p>
                                <strong>Topic label:</strong> {nextTopic?.title ?? 'null (general)'}
                              </p>
                              {nextTopic ? (
                                <ul aria-label="Exact topic signal counts">
                                  {nextTopic.signals.map((signal) => (
                                    <li key={signal.kind}>
                                      {signal.kind}: {signal.count}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p>Topic signals: none (general).</p>
                              )}
                              <p>
                                <strong>Follow-up angle:</strong> {roleAngle(localNext)}
                              </p>
                            </section>
                            <details open>
                              <summary>Current question and answers to send</summary>
                              <p className="text-xs whitespace-pre-wrap break-words">
                                {session.current.text}
                              </p>
                              <p className="text-xs whitespace-pre-wrap break-words">{answer}</p>
                              {history.map((t, i) => (
                                <div
                                  key={i}
                                  className="border-t border-line pt-1 text-xs whitespace-pre-wrap break-words"
                                >
                                  <p>{t.question}</p>
                                  <p>{t.answer}</p>
                                </div>
                              ))}
                            </details>
                            <label className="flex gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={consent}
                                disabled={!canModel}
                                onChange={(e) => setConsent(e.target.checked)}
                              />{' '}
                              I approve sending exactly this turn, shown history, topic label and
                              signal counts, and follow-up angle to the configured model. This does
                              not authorize future turns.
                            </label>
                            <Button disabled={!canModel || !consent} onClick={sendModel}>
                              Send approved panel turn
                            </Button>
                          </>
                        )}
                      </>
                    )}
                    {pending && requestKind === 'model' && (
                      <Button
                        disabled={cancelled}
                        variant="danger"
                        onClick={() => {
                          seq.current++
                          setCancelled(true)
                          setConsent(false)
                          setMessage(
                            'Response cancelled locally; the approved provider request may still finish. Wait before sending another turn.'
                          )
                        }}
                      >
                        Cancel pending response
                      </Button>
                    )}
                  </section>
                )}
              </>
            )
          )}
          <Button variant="secondary" onClick={clear}>
            Finish and clear private transcript
          </Button>
        </>
      )}
      {pending && (
        <p role="status">
          {cancelled
            ? 'Waiting for cancelled request to settle…'
            : 'Working on the explicit request…'}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </Card>
  )
}
