import { Button } from '../components/ui/button'
import { useAgent } from './agent-context'
import { AgentSteps } from './agent-steps'

/** One opt-in suggestion at a time, shown on any screen. Nothing here takes focus or blocks work. */
export function AgentWakeCard(): React.JSX.Element | null {
  const { wake, busy, run, dismissWake } = useAgent()
  if (!wake) return null
  return (
    <section
      aria-label="Agent suggestion"
      className="mb-4 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <div role="status" className="text-sm">
        <p>{wake.text}</p>
        {wake.ai_text && <p className="mt-1 text-muted">AI tip: {wake.ai_text}</p>}
      </div>
      <AgentSteps steps={wake.steps ?? []} />
      <div className="flex flex-wrap gap-2">
        {(wake.suggestions ?? []).map((item) => (
          <Button
            key={item.label}
            disabled={busy}
            onClick={() => {
              void run(item.action, item.args).then((ok) => ok && dismissWake())
            }}
          >
            {item.label}
          </Button>
        ))}
        <Button variant="ghost" onClick={dismissWake}>
          Dismiss suggestion
        </Button>
      </div>
    </section>
  )
}
