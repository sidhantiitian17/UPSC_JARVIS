/* eslint-disable react-refresh/only-export-components -- the hook and its panel belong together */
import { useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { GATE_SUPPLEMENT_MESSAGES, type GateSupplementKey } from '../i18n/screens/gate-supplements'
import { screenText } from '../i18n/screens/types'

export type ApplicationPart = components['schemas']['ApplicationOut']
type Question = components['schemas']['ApplicationQuestion']
type Answer = components['schemas']['ApplicationAnswer']

const POLL_MS = 3000
const path = (sessionId: number): string => `/sessions/${sessionId}/gate/application`

/** Starts the preparation and answers at once; the gate itself never waits for it. */
export const prepareApplication = (sessionId: number): Promise<ApplicationPart> =>
  api('POST', path(sessionId))

/** The part once it is known, or null. A failure leaves it out: the scored gate does not need it. */
export function useApplicationPart(sessionId: number, enabled: boolean): ApplicationPart | null {
  const [part, setPart] = useState<ApplicationPart | null>(null)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = (): void => {
      prepareApplication(sessionId)
        .then((next) => {
          if (!alive) return
          failures = 0
          setPart(next)
          if (next.state === 'preparing') timer = setTimeout(check, POLL_MS)
        })
        .catch(() => {
          // A busy sidecar must not silently drop the part: retry a few times.
          if (alive && failures < 3) {
            failures += 1
            timer = setTimeout(check, POLL_MS)
          }
        })
    }
    check()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [sessionId, enabled])
  return part
}

function QuestionCard({
  sessionId,
  question
}: {
  sessionId: number
  question: Question
}): React.JSX.Element {
  const { locale } = useLocale()
  const t = (key: GateSupplementKey, vars?: Record<string, string | number>): string =>
    screenText(GATE_SUPPLEMENT_MESSAGES, locale, key, vars)
  const [answer, setAnswer] = useState<Answer | null>(question.answer)
  const [reported, setReported] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [lastChoice, setLastChoice] = useState<number | null>(null)
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setFailed(false)
    try {
      await work()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const url = `${path(sessionId)}/${question.id}`
  if (reported)
    return (
      <li role="status" className="text-sm text-muted">
        {t('reported')}
      </li>
    )
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <p className="text-xs text-muted">
        {question.kind === 'application' ? t('applicationLabel') : t('blankLabel')}
      </p>
      <p>{question.stem}</p>
      <div role="group" aria-label={t('options')} className="flex flex-col gap-2">
        {question.options.map((option, i) => (
          <Button
            key={i}
            className="justify-start text-left"
            disabled={busy || answer !== null}
            aria-pressed={answer?.chosen_index === i}
            onClick={() => {
              setLastChoice(i)
              void run(async () =>
                setAnswer(await api<Answer>('POST', `${url}/answer`, { chosen_index: i }))
              )
            }}
          >
            {option}
          </Button>
        ))}
      </div>
      {answer && (
        <div role="status" className="flex flex-col gap-2">
          <p className="font-semibold">
            {answer.correct
              ? t('correct')
              : t('incorrect', { answer: question.options[answer.answer_index] })}
          </p>
          {question.kind === 'application' && answer.explanation && <p>{answer.explanation}</p>}
          <blockquote className="border-l-2 border-line pl-3 text-sm text-muted">
            “{answer.source_quote}”
            <footer>{t('source', { page: question.page, paragraph: question.ordinal + 1 })}</footer>
          </blockquote>
        </div>
      )}
      {failed && (
        <div className="flex items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {t('notSaved')}
          </p>
          {lastChoice !== null && answer === null && (
            <Button
              disabled={busy}
              onClick={() =>
                void run(async () =>
                  setAnswer(
                    await api<Answer>('POST', `${url}/answer`, { chosen_index: lastChoice })
                  )
                )
              }
            >
              {t('retry')}
            </Button>
          )}
        </div>
      )}
      <Button
        className="self-start"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await api('POST', `${url}/report`)
            setReported(true)
          })
        }
      >
        {t('report')}
      </Button>
    </li>
  )
}

export function ApplicationPanel({ part }: { part: ApplicationPart }): React.JSX.Element | null {
  const { locale } = useLocale()
  const t = (key: GateSupplementKey, vars?: Record<string, string | number>): string =>
    screenText(GATE_SUPPLEMENT_MESSAGES, locale, key, vars)
  if (part.state !== 'ready' || !part.questions.length) return null
  return (
    <section aria-label={t('applicationHeading')} className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{t('applicationHeading')}</h2>
      <p className="text-sm text-muted">{t('applicationUnscored')}</p>
      {part.note && (
        <p className="text-sm text-muted">
          {part.note} {t('blankFill')}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {part.questions.map((q) => (
          <QuestionCard key={q.id} sessionId={part.session_id} question={q} />
        ))}
      </ul>
    </section>
  )
}
