import type { components } from '@jarvis/shared'
import { useEffect, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Schedule = components['schemas']['PersonalSchedule']
type Decisions = Record<string, components['schemas']['StudyDecision']>
const fields = {
  prompt: 'Question',
  topic: 'Candidate syllabus topic',
  quote: 'Source quote',
  answer: 'Answer to check'
}

function DecisionCheck(): React.JSX.Element {
  const [input, setInput] = useState({ prompt: '', topic: '', quote: '', answer: '', ai: false })
  const [results, setResults] = useState<Decisions>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function check(): Promise<void> {
    setBusy(true)
    setError(false)
    setResults(undefined)
    try {
      setResults(await api<Decisions>('POST', '/review/decisions', input))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <h2 className="text-xl font-semibold">Study decisions</h2>
      <p className="text-sm text-muted">
        Local English word matches only. Topic overlap scores 0–4. A literal quote match cannot
        verify an answer. Nothing is graded or tagged.
      </p>
      <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
        {Object.entries(fields).map(([key, label]) => (
          <label key={key} className="text-sm">
            {label}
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
        <label className="text-sm md:col-span-2">
          <input
            type="checkbox"
            checked={input.ai}
            onChange={(e) => {
              setResults(undefined)
              setInput({ ...input, ai: e.target.checked })
            }}
          />{' '}
          Allow AI for uncertain relevance (question and topic may go to your configured provider)
        </label>
      </fieldset>
      <Button disabled={busy || !input.prompt.trim()} onClick={check}>
        {busy ? 'Checking…' : 'Check decisions'}
      </Button>
      {error && <p role="alert">Could not check decisions. Try again.</p>}
      <ul aria-live="polite">
        {Object.entries(results ?? {}).map(([name, decision]) => (
          <li key={name} className="break-words text-sm">
            {name.replaceAll('_', ' ')}: {decision.value} · {decision.by}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function Personal(): React.JSX.Element {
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
        <h2 className="text-xl font-semibold">Personal review schedule</h2>
        <p className="text-sm text-muted">
          Fit FSRS decay locally on the first 70% of at least 1,000 distinct cards with delayed,
          measured answers. Apply only if prediction error drops on the later 30%. Changes affect
          future reviews, not existing due dates.
        </p>
        {failed && <p role="status">Cannot confirm schedule. Reopen Insights to refresh.</p>}
        {schedule && !failed && (
          <>
            <p role="status">
              {schedule.reason} · decay {schedule.decay}
              {schedule.default_brier != null &&
                schedule.personal_brier != null &&
                ` · Held-out Brier (lower is better): default ${schedule.default_brier.toFixed(5)}, candidate ${schedule.personal_brier.toFixed(5)}`}
            </p>
            <Button disabled={busy} onClick={change}>
              {schedule.active ? 'Restore defaults' : 'Fit and apply if better'}
            </Button>
          </>
        )}
      </Card>
      <DecisionCheck />
    </>
  )
}
