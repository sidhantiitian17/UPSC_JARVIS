import { useLocation } from 'react-router-dom'
import { Button } from '../components/ui/button'
import { AGENT_SUGGESTIONS_EN } from '../i18n/screens/agent-suggestions'
import { useTimer } from '../timer/timer-context'
import { useAgent } from './agent-context'
import { AgentSteps } from './agent-steps'
import { ConfirmCards } from './confirm-cards'

/** What the agent shows on any screen: waiting steps, then one opt-in suggestion. Nothing takes focus. */
export function AgentWakeCard(): React.JSX.Element {
  const { pathname } = useLocation()
  return (
    <>
      {pathname !== '/agent' && (
        <div className="mb-4 empty:hidden">
          <ConfirmCards />
        </div>
      )}
      <Suggestion />
    </>
  )
}

function Suggestion(): React.JSX.Element | null {
  const { wake, busy, run, dismissWake, otherWake } = useAgent()
  const { state: timer } = useTimer()
  if (!wake) return null
  // Nothing to read beside a running focus block; it is back when the block ends.
  if (timer.status === 'running' && timer.kind === 'focus') return null
  return (
    <section
      aria-label="Agent suggestion"
      className="mb-4 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <div role="status" className="text-sm">
        <p>{wake.text}</p>
        {wake.why && <p className="mt-1 text-xs text-muted">{wake.why}</p>}
        {wake.ai_text && <p className="mt-1 text-muted">AI tip: {wake.ai_text}</p>}
      </div>
      <AgentSteps steps={wake.steps ?? []} />
      <div className="flex flex-wrap gap-2">
        {(wake.suggestions ?? []).map((item) => (
          <Button
            key={item.label}
            disabled={busy}
            onClick={() => {
              void run(item.action, item.args).then((ok) => ok && dismissWake(true))
            }}
          >
            {item.label}
          </Button>
        ))}
        {wake.other && (
          <Button variant="ghost" onClick={() => void otherWake()}>
            {wake.other}
          </Button>
        )}
        <Button variant="ghost" onClick={() => dismissWake()}>
          {wake.close || AGENT_SUGGESTIONS_EN.dismiss}
        </Button>
      </div>
    </section>
  )
}
