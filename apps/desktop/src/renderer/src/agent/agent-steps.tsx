import { Button } from '../components/ui/button'
import { useAgent, type AgentStep } from './agent-context'

export const STATUS_WORDS: Record<AgentStep['status'], string> = {
  done: 'Done',
  waiting: 'Waiting for you',
  refused: 'Refused',
  failed: 'Not done',
  rejected: 'You said no',
  undone: 'Undone'
}

/** What really happened, from the app itself and not from the model's words. */
export function AgentSteps({ steps }: { steps: AgentStep[] }): React.JSX.Element | null {
  const { state, undo, busy } = useAgent()
  if (steps.length === 0) return null
  return (
    <ul className="flex flex-col gap-2">
      {steps.map((step, i) => {
        // The log is the truth: an undo taken elsewhere removes the button here too.
        const canUndo =
          step.undoable && state?.log.some((entry) => entry.id === step.log_id && entry.undoable)
        return (
          <li key={step.log_id ?? i} className="rounded-lg border border-line p-3 text-sm">
            <p>
              <span className="font-semibold">{STATUS_WORDS[step.status]}</span> · {step.summary}
            </p>
            {step.lines && step.lines.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1 text-muted">
                {step.lines.map((line, n) => (
                  <li key={n} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
            )}
            {canUndo && step.log_id && (
              <Button
                className="mt-2"
                disabled={busy}
                aria-label={`Undo: ${step.summary}`}
                onClick={() => void undo(step.log_id as string)}
              >
                Undo
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
