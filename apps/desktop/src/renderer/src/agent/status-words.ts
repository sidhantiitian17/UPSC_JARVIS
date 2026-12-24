import type { AgentStep } from './agent-context'

export const STATUS_WORDS: Record<AgentStep['status'], string> = {
  done: 'Done',
  waiting: 'Waiting for you',
  refused: 'Refused',
  failed: 'Not done',
  rejected: 'You said no',
  undone: 'Undone'
}
