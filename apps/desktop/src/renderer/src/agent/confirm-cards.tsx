import { useEffect, useRef } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '../components/ui/button'
import { useAgent } from './agent-context'
import { useChatText } from './chat-text'

/** Steps that wait for the owner: beside the message box on Agent, on top of every other screen. */
export function ConfirmCards(): React.JSX.Element | null {
  const { state, busy, confirm, reject } = useAgent()
  const say = useChatText()
  const box = useRef<HTMLDivElement>(null)
  const pending = state?.running ? state.pending : []
  const newest = pending.at(-1)?.id

  useEffect(() => {
    if (newest) box.current?.scrollIntoView?.({ block: 'nearest' })
  }, [newest])

  if (pending.length === 0) return null
  return (
    <section ref={box} aria-label={say('okTitle')} className="chat-cards">
      <h3 className="flex items-center gap-2 font-semibold">
        <ShieldAlert aria-hidden size={17} className="text-warning" />
        {say('okTitle')}
      </h3>
      <p role="status" className="text-xs text-muted">
        {pending.length === 1 ? say('okOne') : say('okMany', { n: pending.length })}
      </p>
      {pending.map((card) => (
        <section
          key={card.id}
          aria-label={say('okLabel', { title: card.title })}
          className="chat-card"
        >
          <p className="break-words">{card.effect}</p>
          {card.reason === 'outside-text' && (
            <p className="text-sm text-muted">{say('okOutside')}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={busy} onClick={() => void confirm(card)}>
              {say('okYes', { title: card.title.charAt(0).toLowerCase() + card.title.slice(1) })}
            </Button>
            <Button disabled={busy} onClick={() => void reject(card)}>
              {say('okNo')}
            </Button>
          </div>
        </section>
      ))}
    </section>
  )
}
