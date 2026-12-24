import { useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

type Snapshot = {
  stage_days: number[]
  unassigned_cards: number
  groups: {
    node_id: string
    title: string
    eligible_cards: number
    unknown_cards: number
    anchored_cards: number
    stage_counts: number[]
    cards: { card_id: number; pyq_id: string; stage: number | null }[]
  }[]
  interpretation: string
}

export function RecallCycles(): React.JSX.Element {
  const [data, setData] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function load(): Promise<void> {
    setBusy(true)
    setError(false)
    try {
      setData(await api<Snapshot>('GET', '/review/recall-cycles'))
    } catch {
      setData(null)
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Microtheme recall cycles · R1–R4</h2>
          <p className="text-sm text-muted">
            Spaced checkpoints on individual owner-confirmed PYQs, not syllabus mastery.
          </p>
        </div>
        <Button disabled={busy} onClick={() => void load()}>
          {data ? 'Refresh recall cycles' : 'Load recall cycles'}
        </Button>
      </div>
      {busy && <p role="status">Reading local recall evidence…</p>}
      {error && <p role="alert">Could not read recall cycles. Try again.</p>}
      {data && (
        <div className="space-y-3" aria-live="polite">
          <p className="text-sm">
            {data.unassigned_cards} active cards lack an exact qualifying microtheme/source binding.
          </p>
          {!data.groups.length && <p className="text-sm">No qualifying microtheme cards yet.</p>}
          {data.groups.map((group) => (
            <section key={group.node_id} className="space-y-2 rounded-lg border border-line p-3">
              <h3 className="font-semibold">{group.title}</h3>
              <p className="text-sm">
                {group.anchored_cards} of {group.eligible_cards} cards anchored ·{' '}
                {group.unknown_cards} unknown
              </p>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {data.stage_days.map((days, i) => (
                  <li key={days} className="rounded-md border border-line p-2">
                    <p className="text-xs text-muted">R{i + 1} · ≥{days}d</p>
                    <p className="font-semibold">
                      {group.stage_counts[i]} of {group.eligible_cards}
                    </p>
                  </li>
                ))}
              </ul>
              <details>
                <summary className="cursor-pointer text-sm">Individual card evidence</summary>
                <ul className="mt-2 space-y-1 text-xs">
                  {group.cards.map((card) => (
                    <li key={card.card_id}>
                      {card.pyq_id}:{' '}
                      {card.stage === null
                        ? 'Unknown'
                        : card.stage === 0
                          ? 'Anchored'
                          : `R${card.stage} reached`}
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          ))}
          <p className="text-sm text-muted">{data.interpretation}</p>
        </div>
      )}
    </Card>
  )
}
