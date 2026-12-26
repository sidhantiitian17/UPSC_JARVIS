import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { api } from '../api/client'
import { useLocale } from '../i18n/locale-context'
import { PLANNER_MESSAGES, type PlannerMessageKey } from '../i18n/screens/planner'
import { screenText } from '../i18n/screens/types'

type Recovery = components['schemas']['RecoveryOut']
type Plan = components['schemas']['PlanOut']

function PlanPreview({ title, plan }: { title: string; plan: Plan }): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
  return (
    <div className="rounded border border-line p-3">
      <h3 className="font-medium">
        {title} · {msg('minutesShort', { minutes: plan.planned_minutes })}
      </h3>
      {plan.blocks.length ? (
        <ol className="mt-2 space-y-1 text-sm">
          {plan.blocks.map((block, index) => (
            <li key={index}>
              {block.kind === 'recovery'
                ? msg('generalRestudy')
                : block.subject || block.kind.replace('_', ' ')}{' '}
              · {msg('minutesShort', { minutes: block.minutes })}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">{msg('noBlocksFit')}</p>
      )}
    </div>
  )
}

export function RecoveryCard(): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: PlannerMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PLANNER_MESSAGES, locale, key, vars)
  const [minutes, setMinutes] = useState('')
  const [preview, setPreview] = useState<Recovery | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const seq = useRef(0)
  const budget = Number(minutes)
  const valid = minutes.trim() !== '' && Number.isInteger(budget) && budget >= 0 && budget <= 960
  useEffect(
    () => () => {
      seq.current += 1
    },
    []
  )
  async function load(): Promise<void> {
    if (!valid) return
    const id = ++seq.current
    setBusy(true)
    setError(false)
    setPreview(null)
    try {
      const result = await api<Recovery>('POST', '/planner/recovery', { remaining_minutes: budget })
      if (id === seq.current) setPreview(result)
    } catch {
      if (id === seq.current) setError(true)
    } finally {
      if (id === seq.current) setBusy(false)
    }
  }
  return (
    <Card role="region" aria-label={msg('recoveryAria')} lang={locale}>
      <h2 className="text-xl font-semibold">{msg('recoveryHeading')}</h2>
      <p className="mt-1 text-sm text-muted">{msg('recoveryIntro')}</p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void load()
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          {msg('remainingMinutesToday')}
          <input
            className="rounded border border-line bg-app-bg p-2"
            type="number"
            min="0"
            max="960"
            step="1"
            required
            value={minutes}
            onChange={(event) => {
              seq.current += 1
              setMinutes(event.currentTarget.value)
              setPreview(null)
              setError(false)
              setBusy(false)
            }}
          />
        </label>
        <Button type="submit" disabled={!valid || busy}>
          {msg('previewRecovery')}
        </Button>
      </form>
      {busy && (
        <p role="status" className="text-sm text-muted">
          {msg('buildingPreview')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {msg('recoveryError')}
        </p>
      )}
      {preview && (
        <div className="mt-3 space-y-3">
          <p className="text-sm">
            {msg('recoveryYesterday', {
              date: preview.yesterday_date,
              committed:
                preview.committed_minutes === null
                  ? msg('noSavedCommitment')
                  : msg('committedMinutes', { minutes: preview.committed_minutes }),
              verified: preview.verified_minutes
            })}
          </p>
          <p className="text-sm font-medium">
            {preview.deficit_minutes === null
              ? msg('deficitUnknown')
              : preview.unallocated_deficit_minutes === null
                ? msg('deficitSummaryUnknownRemaining', {
                    deficit: preview.deficit_minutes,
                    allocated: preview.allocated_recovery_minutes
                  })
                : msg('deficitSummary', {
                    deficit: preview.deficit_minutes,
                    allocated: preview.allocated_recovery_minutes,
                    unallocated: preview.unallocated_deficit_minutes
                  })}
          </p>
          <PlanPreview title={msg('ordinaryPlanTitle')} plan={preview.ordinary} />
          {preview.recovery ? (
            <PlanPreview title={msg('optionalRecoveryTitle')} plan={preview.recovery} />
          ) : (
            <p className="text-sm text-muted">{msg('noEligibleRecovery')}</p>
          )}
          <p className="text-xs text-muted">{msg('recoveryFooter')}</p>
        </div>
      )}
    </Card>
  )
}
