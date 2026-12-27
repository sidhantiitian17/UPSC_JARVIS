import { Button } from '../components/ui/button'
import { useAgent } from './agent-context'

/** The exact text of what an online AI gets, with the owner's yes or its withdrawal. */
export function ConsentBox({
  unsaved = false,
  onlyWhenNeeded = false
}: {
  unsaved?: boolean
  onlyWhenNeeded?: boolean
}): React.JSX.Element | null {
  const { state, busy, control } = useAgent()
  const consent = state?.consent
  if (!consent || (onlyWhenNeeded && consent.accepted)) return null
  return (
    <section aria-label="What is sent" className="rounded-lg border border-line p-3 text-sm">
      <p>{consent.text}</p>
      <div className="mt-3">
        {consent.accepted ? (
          <Button disabled={busy} onClick={() => void control('DELETE', '/agent/consent')}>
            Stop sending to this AI
          </Button>
        ) : (
          <Button
            disabled={busy || unsaved}
            onClick={() =>
              void control('POST', '/agent/consent', { digest: consent.digest, confirmed: true })
            }
          >
            I agree, use this AI
          </Button>
        )}
      </div>
    </section>
  )
}
