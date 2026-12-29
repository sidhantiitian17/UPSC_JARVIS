import { Button } from '../components/ui/button'
import { useAgent } from './agent-context'
import { useChatText } from './chat-text'

/** The exact text of what an online AI gets, with the owner's yes or its withdrawal. */
export function ConsentBox({
  unsaved = false,
  onlyWhenNeeded = false
}: {
  unsaved?: boolean
  onlyWhenNeeded?: boolean
}): React.JSX.Element | null {
  const { state, busy, control } = useAgent()
  const say = useChatText()
  const consent = state?.consent
  if (!consent || (onlyWhenNeeded && consent.accepted)) return null
  return (
    <section aria-label={say('sentTitle')} className="rounded-lg border border-line p-3 text-sm">
      <p>{consent.text}</p>
      <div className="mt-3">
        {consent.accepted ? (
          <Button disabled={busy} onClick={() => void control('DELETE', '/agent/consent')}>
            {say('consentStop')}
          </Button>
        ) : (
          <Button
            disabled={busy || unsaved}
            onClick={() =>
              void control('POST', '/agent/consent', { digest: consent.digest, confirmed: true })
            }
          >
            {say('consentYes')}
          </Button>
        )}
      </div>
    </section>
  )
}
