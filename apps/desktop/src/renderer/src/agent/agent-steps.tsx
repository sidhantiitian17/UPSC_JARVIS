import {
  Check,
  ChevronRight,
  CircleSlash,
  Hourglass,
  Undo2,
  X,
  type LucideIcon
} from 'lucide-react'
import { useAgent, type AgentStep } from './agent-context'
import { useChatText } from './chat-text'

const ICONS: Record<AgentStep['status'], LucideIcon> = {
  done: Check,
  waiting: Hourglass,
  refused: CircleSlash,
  failed: X,
  rejected: X,
  undone: Undo2
}

/** What really happened, from the app itself and not from the model's words: one row for each step. */
export function AgentSteps({
  steps,
  open = true
}: {
  steps: AgentStep[]
  /** Whether the details are in view from the start. */
  open?: boolean
}): React.JSX.Element | null {
  const { state, undo, busy } = useAgent()
  const say = useChatText()
  if (steps.length === 0) return null
  return (
    <ul className="chat-steps">
      {steps.map((step, i) => {
        // The log is the truth: an undo taken elsewhere removes the button here too.
        const canUndo =
          step.undoable && state?.log.some((entry) => entry.id === step.log_id && entry.undoable)
        const Icon = ICONS[step.status]
        const said = (
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="font-semibold">{say(step.status)}</span>{' '}
            <span className="text-muted">{step.summary}</span>
          </span>
        )
        return (
          <li key={step.log_id ?? i} data-status={step.status}>
            {step.lines && step.lines.length > 0 ? (
              <details open={open}>
                <summary>
                  <Icon aria-hidden size={15} className="chat-step-icon" />
                  {said}
                  <ChevronRight aria-hidden size={15} className="chat-step-more" />
                </summary>
                <ul>
                  {step.lines.map((line, n) => (
                    <li key={n}>{line}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <div className="chat-step-plain">
                <Icon aria-hidden size={15} className="chat-step-icon" />
                {said}
              </div>
            )}
            {canUndo && step.log_id && (
              <button
                type="button"
                className="chat-text-button"
                disabled={busy}
                aria-label={say('undoStep', { step: step.summary })}
                onClick={() => void undo(step.log_id as string)}
              >
                {say('undo')}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
