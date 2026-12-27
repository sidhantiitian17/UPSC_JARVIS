import { usePersonalText, type PersonalKey } from '../i18n/screens/insights-personal'
import type { components } from '@jarvis/shared'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Schedule = components['schemas']['PersonalSchedule']
type Decisions = Record<string, components['schemas']['StudyDecision']>
const fields = {
  prompt: 'fieldPrompt',
  topic: 'fieldTopic',
  quote: 'fieldQuote',
  answer: 'fieldAnswer'
} as const

const DECISION_LABEL: Record<string, PersonalKey | undefined> = {
  syllabus_node: 'headSyllabus',
  grounded: 'headGrounded',
  directive: 'headDirective',
  trap_flag: 'headTrap',
  upsc_relevance: 'headRelevance'
}
function DecisionCheck(): React.JSX.Element {
  const t = usePersonalText()
  const labelFor = (name: string): string => {
    const label = Object.prototype.hasOwnProperty.call(DECISION_LABEL, name)
      ? DECISION_LABEL[name]
      : undefined
    return label ? t(label) : name.replaceAll('_', ' ')
  }
  const [input, setInput] = useState({ prompt: '', topic: '', quote: '', answer: '' })
  const [results, setResults] = useState<Decisions>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function check(): Promise<void> {
    setBusy(true)
    setError(false)
    setResults(undefined)
    try {
      setResults(await api<Decisions>('POST', '/review/decisions', { ...input, ai: false }))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-semibold">{t('decisionHeading')}</h2>
      <p className="text-sm text-muted">{t('decisionRules')}</p>
      <p className="text-sm text-muted">{t('decisionAiOff')}</p>
      <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
        {Object.entries(fields).map(([key, label]) => (
          <label key={key} className="text-sm">
            {t(label)}
            <textarea
              className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2"
              maxLength={key === 'topic' ? 200 : key === 'answer' ? 1000 : 4000}
              onChange={(e) => {
                setResults(undefined)
                setInput({ ...input, [key]: e.target.value })
              }}
            />
          </label>
        ))}
      </fieldset>
      <Button disabled={busy || !input.prompt.trim()} onClick={check}>
        {busy ? t('decisionChecking') : t('decisionCheck')}
      </Button>
      {error && <p role="alert">{t('decisionError')}</p>}
      <ul aria-live="polite">
        {Object.entries(results ?? {}).map(([name, decision]) => (
          <li key={name} className="break-words text-sm">
            {labelFor(name)}: {decision.value} · {decision.by}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function Personal(): React.JSX.Element {
  const t = usePersonalText()
  const [schedule, setSchedule] = useState<Schedule>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    api<Schedule>('GET', '/review/personal')
      .then((data) => current && setSchedule(data))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [])

  async function change(): Promise<void> {
    setBusy(true)
    setFailed(false)
    try {
      setSchedule(
        await api<Schedule>('POST', '/review/personal', {
          action: schedule?.active ? 'reset' : 'apply'
        })
      )
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card className="space-y-3">
        <h2 className="text-xl font-semibold">{t('scheduleHeading')}</h2>
        <p className="text-sm text-muted">{t('scheduleHint')}</p>
        {failed && <p role="status">{t('scheduleError')}</p>}
        {schedule && !failed && (
          <>
            <p role="status">
              {t('scheduleValues', { reason: schedule.reason, decay: schedule.decay })}
              {schedule.default_brier != null &&
                schedule.personal_brier != null &&
                t('scheduleBrier', {
                  default: schedule.default_brier.toFixed(5),
                  candidate: schedule.personal_brier.toFixed(5)
                })}
            </p>
            <Button disabled={busy} onClick={change}>
              {schedule.active ? t('scheduleDefaults') : t('scheduleApply')}
            </Button>
          </>
        )}
      </Card>
      <DecisionCheck />
    </>
  )
}
