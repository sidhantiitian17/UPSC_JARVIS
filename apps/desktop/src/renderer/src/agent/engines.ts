import type { AgentChatKey } from '../i18n/screens/agent-chat'
import type { AgentPreferences, AgentState } from './agent-context'

type Engine = [AgentPreferences['engine'], string]

const ENGINES: Engine[] = [
  ['off', 'No AI, fixed rules only'],
  ['local', 'Local model on this PC'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key']
]

/** The same choices in the owner's language; a plan keeps the name that the owner gave it. */
export const ENGINE_WORDS: Partial<Record<AgentPreferences['engine'], AgentChatKey>> = {
  off: 'engineOff',
  local: 'engineLocal',
  router: 'engineRouter',
  omniroute: 'engineOmni',
  gemini: 'engineGemini'
}

/** The owner's own subscriptions, one entry for each account; none unless this computer has them on. */
export const ownPlans = (state: AgentState | null): Engine[] =>
  state?.own_plans.map(({ id, label }) => [
    id,
    id === 'google' ? `${label} — Powered by Antigravity` : label
  ]) ?? []

export const enginesFor = (state: AgentState): Engine[] => [...ENGINES, ...ownPlans(state)]

/** The section of Settings that the Agent screen links to. */
export const AI_AND_CHATS = 'ai-chats-heading'
