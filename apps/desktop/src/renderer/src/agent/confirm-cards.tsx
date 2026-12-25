import { useEffect, useRef } from 'react'
import { Button } from '../components/ui/button'
import { useAgent } from './agent-context'

/** Steps that wait for the owner: beside the message box on Agent, on top of every other screen. */
export function ConfirmCards(): React.JSX.Element | null {
  const { state, busy, confirm, reject } = useAgent()
  const box = useRef<HTMLDivElement>(null)
  const pending = state?.running ? state.pending : []
  const newest = pending.at(-1)?.id

  useEffect(() => {
    if (newest) box.current?.scrollIntoView?.({ block: 'nearest' })
  }, [newest])

  if (pending.length === 0) return null
  return (
    <section
      ref={box}
      aria-label="Needs your OK"
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2 p-3"
    >
      <h3 className="text-lg font-semibold">Needs your OK</h3>
      <p role="status" className="text-sm text-muted">
        {pending.length === 1 ? 'One step waits' : `${pending.length} steps wait`} for you. Nothing
        below has happened yet. Each card works once and expires after five minutes.
      </p>
      {pending.map((card) => (
        <section
          key={card.id}
          aria-label={`Confirm: ${card.title}`}
          className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
        >
          <p className="break-words">{card.effect}</p>
          {card.reason === 'outside-text' && (
            <p className="text-sm text-muted">
              The agent has read text from a book, paper or headline in this chat, so it asks before
              every change.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void confirm(card)}>
              Yes, {card.title.charAt(0).toLowerCase() + card.title.slice(1)}
            </Button>
            <Button disabled={busy} onClick={() => void reject(card)}>
              No
            </Button>
          </div>
        </section>
      ))}
    </section>
  )
}
