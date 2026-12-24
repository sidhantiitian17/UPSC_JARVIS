import { useEffect, useRef, useState } from 'react'
import type { components } from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { api } from '../api/client'

type Recovery = components['schemas']['RecoveryOut']
type Plan = components['schemas']['PlanOut']

function PlanPreview({ title, plan }: { title: string; plan: Plan }): React.JSX.Element {
  return (
    <div className="rounded border border-line p-3">
      <h3 className="font-medium">
        {title} · {plan.planned_minutes} min
      </h3>
      {plan.blocks.length ? (
        <ol className="mt-2 space-y-1 text-sm">
          {plan.blocks.map((block, index) => (
            <li key={index}>
              {block.kind === 'recovery'
                ? 'General re-study (choose material)'
                : block.subject || block.kind.replace('_', ' ')}{' '}
              · {block.minutes} min
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">No blocks fit.</p>
      )}
    </div>
  )
}

export function RecoveryCard(): React.JSX.Element {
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
    <Card role="region" aria-label="Yesterday recovery preview">
      <h2 className="text-xl font-semibold">Yesterday’s recovery preview</h2>
      <p className="mt-1 text-sm text-muted">
        Optional comparison using yesterday’s stored commitment and rounded verified minutes. No
        missed subject is inferred. Nothing is committed or credited.
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void load()
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Remaining available minutes today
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
          Preview recovery options
        </Button>
      </form>
      {busy && (
        <p role="status" className="text-sm text-muted">
          Building local preview…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          Could not load the recovery preview.
        </p>
      )}
      {preview && (
        <div className="mt-3 space-y-3">
          <p className="text-sm">
            Yesterday ({preview.yesterday_date}):{' '}
            {preview.committed_minutes === null
              ? 'No saved commitment'
              : `${preview.committed_minutes} min committed`}{' '}
            · {preview.verified_minutes} min verified (rounded).
          </p>
          <p className="text-sm font-medium">
            {preview.deficit_minutes === null
              ? 'Deficit unknown without a commitment.'
              : `${preview.deficit_minutes} min deficit · ${preview.allocated_recovery_minutes} min optional allocation · ${preview.unallocated_deficit_minutes} min unallocated`}
          </p>
          <PlanPreview title="Ordinary plan" plan={preview.ordinary} />
          {preview.recovery ? (
            <PlanPreview title="Optional recovery variant" plan={preview.recovery} />
          ) : (
            <p className="text-sm text-muted">
              No eligible recovery block within the remaining budget and recorded deficit.
            </p>
          )}
          <p className="text-xs text-muted">
            A time allocation is not verified recovery. Choose your own material; neither preview is
            committed.
          </p>
        </div>
      )}
    </Card>
  )
}
