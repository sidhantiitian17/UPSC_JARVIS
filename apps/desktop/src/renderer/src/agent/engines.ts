import type { AgentPreferences, AgentState } from './agent-context'

type Engine = [AgentPreferences['engine'], string]

const ENGINES: Engine[] = [
  ['off', 'No AI, fixed rules only'],
  ['local', 'Local model on this PC'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key']
]

/** The owner's own subscriptions, one entry for each account; none unless this computer has them on. */
export const ownPlans = (state: AgentState | null): Engine[] =>
  state?.own_plans.map(({ id, label }) => [id, label]) ?? []

export const enginesFor = (state: AgentState): Engine[] => [...ENGINES, ...ownPlans(state)]

/** The section of Settings that the Agent screen links to. */
export const AI_AND_CHATS = 'ai-chats-heading'
