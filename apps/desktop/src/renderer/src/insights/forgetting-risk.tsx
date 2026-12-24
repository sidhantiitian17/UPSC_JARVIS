import { useRef, useEffect, useState } from 'react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Card } from '../components/ui/card'
import { Button } from '../components/ui/button'

type Snapshot = components['schemas']['RiskOut']
const percent = (value: number): string => `${Math.round(value * 1000) / 10}%`

export function ForgettingRisk(): React.JSX.Element {
  const [result, setResult] = useState<Snapshot | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const sequence = useRef(0)

  useEffect(
    () => () => {
      sequence.current += 1
    },
    []
  )

  async function load(): Promise<void> {
    const id = ++sequence.current
    setBusy(true)
    setError(false)
    setResult(null)
    try {
      const value = await api<Snapshot>('GET', '/review/risk')
      if (id === sequence.current) setResult(value)
    } catch {
      if (id === sequence.current) setError(true)
    } finally {
      if (id === sequence.current) setBusy(false)
    }
  }

  return (
    <Card role="region" aria-label="Forgetting risk estimates">
      <h2 className="text-xl font-semibold">Forgetting risk</h2>
      <p className="mt-1 text-sm text-muted">
        FSRS estimates for eligible scheduled cards, grouped by their stored syllabus assignment.
        These are not syllabus mastery or exam predictions. Due dates and modeled retention are
        separate.
      </p>
      <Button
        className="mt-3"
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={() => void load()}
      >
        Load retention estimates
      </Button>
      {busy && (
        <p role="status" className="mt-2">
          Loading retention estimates…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-danger">
          Could not load retention estimates.
        </p>
      )}
      {result && (
        <div className="mt-4 space-y-3">
          <p className="text-sm">
            {result.total_cards} eligible cards · FSRS target {percent(result.target_retention)}
          </p>
          <p className="text-xs text-muted">
            Snapshot: {result.as_of} UTC. {result.nodes_without_cards} syllabus nodes have no
            eligible cards; this is not zero recall.
          </p>
          {!result.groups.length && (
            <p className="text-sm text-muted">No eligible cards to model.</p>
          )}
          <ul className="space-y-2">
            {result.groups.map((group) => (
              <li key={group.node_id ?? 'unassigned'} className="rounded-lg border border-line p-3">
                <h3 className="font-medium">{group.title}</h3>
                <p className="text-xs text-muted">
                  {group.node_reviewed === null
                    ? 'Assignment unavailable'
                    : group.node_reviewed
                      ? 'Owner-reviewed syllabus node'
                      : 'Draft syllabus node'}{' '}
                  · {group.cards} cards
                </p>
                <p className="mt-2 text-sm">
                  {group.mean_retrievability === null
                    ? 'No modeled estimate'
                    : `${percent(group.mean_retrievability)} modeled mean`}
                </p>
                <p className="text-xs text-muted">
                  {group.modeled} modeled · {group.unknown} unknown · {group.below_target} below
                  target · {group.due_now} due now
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
