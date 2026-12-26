import { useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type NextStudy = components['schemas']['NextStudyOut']

const KIND_LABEL: Record<string, string> = {
  forgetting_risk: 'Bhoolne ka risk',
  static_behind_news: 'News ke peeche static',
  drift_under_served: 'High-yield, kam time',
  drift_heavily_studied: 'Zyada time ja raha hai',
  source_budget: 'Sources zyada ho gaye'
}

export function NextStudyCard(): React.JSX.Element {
  const [result, setResult] = useState<NextStudy | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  async function load(): Promise<void> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      setResult(await api<NextStudy>('GET', '/planner/next-study'))
    } catch {
      setError('Aaj ki list nahi aa saki. Local service check karke dobara try karo.')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  async function toggle(id: string, approved: boolean): Promise<void> {
    if (!result || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    const ids = result.suggestions
      .filter((s) => (s.id === id ? !approved : s.approved))
      .map((s) => s.id)
    try {
      setResult(
        await api<NextStudy>('POST', '/planner/next-study/approve', {
          date: result.date,
          suggestion_ids: ids,
          plan_hash: result.plan_hash
        })
      )
    } catch {
      setError('Approval save nahi hua — list ya plan badal gaya hoga. Dobara load karo.')
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return (
    <Card role="region" aria-label="Aaj kya padhun" className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Aaj kya padhun?</h2>
      <p className="text-sm text-muted">
        Drift, bhoolne ka risk, news ke peeche ka static aur sources ki ginti — sab mila kar ek
        chhoti list, har sujhaav ke peeche wajah aur numbers. Planner apne aap nahi badlega;
        approve karna tumhare haath mein hai.
      </p>
      <Button
        className="self-start"
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => void load()}
      >
        {result ? 'List dobara banao' : 'Aaj ki list banao'}
      </Button>
      {busy && (
        <p role="status" className="text-sm">
          List ban rahi hai…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {result && (
        <>
          <p className="text-sm text-muted">
            {result.exam_date
              ? `Exam ${result.exam_date} · ${result.days_left} din baaki${result.mode === 'last_60' ? ' · last 60: revision pehle' : ''}`
              : 'Exam date set nahi hai; bina uske ranking bani hai.'}
          </p>
          {!result.suggestions.length && (
            <p className="text-sm text-muted">
              Abhi koi pakka sujhaav nahi hai — data kam hai, guess nahi kiya gaya.
            </p>
          )}
          <ul className="space-y-2">
            {result.suggestions.map((suggestion) => (
              <li key={suggestion.id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-medium">{suggestion.title}</h3>
                  <span className="text-xs text-muted">
                    {KIND_LABEL[suggestion.kind] ?? suggestion.kind}
                    {suggestion.also.length > 0 &&
                      ` · saath mein: ${suggestion.also.map((k) => KIND_LABEL[k] ?? k).join(', ')}`}
                  </span>
                </div>
                <p className="mt-1 text-sm">{suggestion.reason}</p>
                <p className="mt-1 text-xs text-muted">
                  {Object.entries(suggestion.data)
                    .filter(([, value]) => value !== null)
                    .map(([key, value]) => `${key}: ${String(value)}`)
                    .join(' · ')}
                </p>
                {suggestion.detail.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-muted">
                    {suggestion.detail.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
                <Button
                  className="mt-2"
                  type="button"
                  variant={suggestion.approved ? 'primary' : 'secondary'}
                  disabled={busy}
                  aria-pressed={suggestion.approved}
                  onClick={() => void toggle(suggestion.id, suggestion.approved)}
                >
                  {suggestion.approved ? 'Approved ✓ (undo)' : 'Approve karo'}
                </Button>
              </li>
            ))}
          </ul>
          <ul className="space-y-1 text-xs text-muted">
            {result.signals.map((signal) => (
              <li key={signal.kind}>
                {signal.kind}: {signal.note}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{result.note}</p>
        </>
      )}
    </Card>
  )
}
