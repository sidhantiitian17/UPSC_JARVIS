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

/** The owner's own subscriptions, one entry for each account. Antigravity is always offered. */
export const ownPlans = (state: AgentState | null): Engine[] =>
  state?.own_plans.map(({ id, label }): Engine => [
    id,
    id === 'google' ? 'Antigravity — Powered by Antigravity' : label
  ]) ?? []

/** Antigravity, the AI brain, first; the other options stay below for whoever has no Google plan. */
export const enginesFor = (state: AgentState): Engine[] => {
  const plans = ownPlans(state)
  return [
    ...plans.filter(([id]) => id === 'google'),
    ...ENGINES,
    ...plans.filter(([id]) => id !== 'google')
  ]
}

/** The section of Settings that the Agent screen links to. */
export const AI_AND_CHATS = 'ai-chats-heading'
