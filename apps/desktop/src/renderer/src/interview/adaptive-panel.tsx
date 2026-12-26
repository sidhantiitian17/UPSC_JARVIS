import { useLocale } from '../i18n/locale-context'
import { INTERVIEW_CORE_MESSAGES, type InterviewCoreKey } from '../i18n/screens/interview-core'
import { screenText } from '../i18n/screens/types'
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
  type Session
} from './adaptive-panel-model'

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
  const { locale } = useLocale()
  const msg = (key: InterviewCoreKey, vars?: Record<string, string | number>): string =>
    screenText(INTERVIEW_CORE_MESSAGES, locale, key, vars)
  const { privacyPending, privacyUncertain, privacyRevision } = useGate()
  if (privacyPending || privacyUncertain)
    return (
      <p lang={locale} className="text-sm text-muted">
        {msg('privacyCleared')}
      </p>
    )
  return <AdaptiveCurrent key={privacyRevision} />
}
function AdaptiveCurrent(): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: InterviewCoreKey, vars?: Record<string, string | number>): string =>
    screenText(INTERVIEW_CORE_MESSAGES, locale, key, vars)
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
  const [message, setMessage] = useState<InterviewCoreKey | null>(null)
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
    setMessage(null)
    try {
      await action(alive)
    } catch {
      if (alive()) {
        setConsent(false)
        setMessage(kind === 'model' ? 'modelRefused' : 'configFailed')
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
    setMessage(null)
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
      setMessage('noAdvance')
      return
    }
    setSession(next)
    setAnswer('')
    setConsent(false)
    setSendPreview(false)
    setMessage(null)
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
      setMessage(null)
    })
  }
  return (
    <Card
      role="region"
      aria-label={msg('adaptiveAria')}
      lang={locale}
      className="space-y-4 min-w-0 [&_button]:min-w-0 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:break-words"
    >
      <div>
        <h2 className="text-lg font-semibold">{msg('adaptiveHeading')}</h2>
        <p className="text-sm text-muted">{msg('adaptiveIntro')}</p>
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
            {msg('loadSignals')}
          </Button>
          {context && (
            <div className="space-y-2 border border-line rounded p-3">
              <p className="text-xs text-muted">{msg('signalExplanation')}</p>
              {!context.roster_available && <p>{msg('rosterUnavailable')}</p>}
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
                    {t.signals.map((s) => `${msg(s.kind)}: ${s.count}`).join(' · ')}
                  </span>
                </label>
              ))}
              {context.omitted_topics > 0 && (
                <p className="text-xs text-muted">
                  {msg('omitted', { count: context.omitted_topics })}
                </p>
              )}
              {context.topics.length === 0 && <p>{msg('noSignals')}</p>}
              <details>
                <summary className="text-xs">{msg('denominators')}</summary>
                <ul className="text-xs">
                  {SIGNALS.map((kind) => {
                    const e = context.evidence.find((x) => x.kind === kind)!
                    return (
                      <li key={kind}>
                        {msg('mapped', {
                          label: msg(kind),
                          mapped: e.mapped,
                          observed: e.observed,
                          unmapped: e.unmapped
                        })}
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
            {msg('generalLocal')}
          </label>
          <p className="text-xs text-muted">{msg('chooseGeneral')}</p>
          <Button
            variant="primary"
            disabled={pending || (!general && selected.length === 0)}
            onClick={() => {
              const created = startSession(id(), context, general ? [] : selected)
              if (created) {
                setSession(created)
                setMessage(null)
              } else setMessage('chooseValid')
            }}
          >
            {msg('startAdaptive')}
          </Button>
        </>
      )}
      {session && (
        <>
          <p className="text-xs text-muted">
            {session.topics.length ? msg('ownerSelected') : msg('generalMode')}{' '}
            {msg('submittedCount', { done: session.turns.length, total: MAX_TURNS })}
          </p>
          {session.turns.length > 0 && (
            <ol aria-label={msg('transcriptAria')} className="space-y-2">
              {session.turns.map((turn, i) => (
                <li key={i} className="rounded border border-line p-3 text-sm">
                  <p className="font-medium">
                    {i + 1}.{' '}
                    {turn.question.origin === 'scripted'
                      ? msg('scripted')
                      : msg('modelPanel', { role: String(turn.question.role) })}{' '}
                    {turn.question.topic ? ' · ' + turn.question.topic.title : ''}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words">{turn.question.text}</p>
                  <p className="mt-2 text-muted">{msg('submittedAnswer')}</p>
                  <p className="whitespace-pre-wrap break-words">{turn.answer}</p>
                </li>
              ))}
            </ol>
          )}
          {session.finished ? (
            <p role="status">{msg('complete')}</p>
          ) : (
            session.current && (
              <>
                <section className="border-l-4 border-accent pl-3 space-y-2">
                  <h3 ref={questionRef} tabIndex={-1} className="font-semibold">
                    {msg('questionNumber', { current: session.turns.length + 1, total: MAX_TURNS })}
                  </h3>
                  <p className="text-xs text-muted">
                    {session.current.origin === 'scripted'
                      ? msg('offlineScript')
                      : msg('configuredPanel', { role: String(session.current.role) })}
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
                    {msg('privatePanelDraft')}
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
                        setMessage(null)
                      }}
                    />
                  </label>
                  <p className="text-xs text-muted">{msg('typedOnly')}</p>
                  <Button variant="primary" disabled={!canAnswer} onClick={submitOffline}>
                    {ending ? msg('submitFinal') : msg('submitScript')}
                  </Button>
                </section>
                {!ending && (
                  <section className="rounded border border-line p-3 space-y-2">
                    <h3 className="font-semibold text-sm">{msg('optionalModel')}</h3>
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
                      {msg('checkModel')}
                    </Button>
                    {route?.status === 'not_connected' && (
                      <p className="text-sm text-muted">{msg('notConnected')}</p>
                    )}
                    {readyRoute(route) && (
                      <>
                        <p className="text-xs break-all">
                          {msg('modelRoute', { model: route.model, endpoint: route.endpoint })}
                        </p>
                        {!session.contextRevision && (
                          <p className="text-xs text-muted">{msg('noContext')}</p>
                        )}
                        <Button
                          disabled={pending || !canModel}
                          aria-expanded={sendPreview}
                          onClick={() => {
                            setSendPreview(!sendPreview)
                            setConsent(false)
                          }}
                        >
                          {msg('reviewExact')}
                        </Button>
                        {sendPreview && (
                          <>
                            <p className="text-xs">
                              {msg('disclosure', { history: history.length })}
                            </p>
                            <section
                              aria-label={msg('metadataAria')}
                              className="rounded border border-line p-2 text-xs space-y-1"
                            >
                              <p>
                                <strong>{msg('topicId')}</strong>{' '}
                                {nextTopic?.id ?? msg('nullGeneral')}
                              </p>
                              <p>
                                <strong>{msg('topicLabel')}</strong>{' '}
                                {nextTopic?.title ?? msg('nullGeneral')}
                              </p>
                              {nextTopic ? (
                                <ul aria-label={msg('signalCounts')}>
                                  {nextTopic.signals.map((signal) => (
                                    <li key={signal.kind}>
                                      {signal.kind}: {signal.count}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p>{msg('noTopicSignals')}</p>
                              )}
                              <p>
                                <strong>{msg('angle')}</strong> {roleAngle(localNext)}
                              </p>
                            </section>
                            <details open>
                              <summary>{msg('currentAndHistory')}</summary>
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
                              {msg('approveTurn')}
                            </label>
                            <Button disabled={!canModel || !consent} onClick={sendModel}>
                              {msg('sendTurn')}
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
                          setMessage('cancelledNotice')
                        }}
                      >
                        {msg('cancelResponse')}
                      </Button>
                    )}
                  </section>
                )}
              </>
            )
          )}
          <Button variant="secondary" onClick={clear}>
            {msg('clearTranscript')}
          </Button>
        </>
      )}
      {pending && <p role="status">{cancelled ? msg('waitingCancelled') : msg('working')}</p>}
      {message && (
        <p role="status" className="text-sm">
          {msg(message)}
        </p>
      )}
    </Card>
  )
}
