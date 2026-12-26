import type { AgentPreferences, AgentState } from './agent-context'

type Engine = [AgentPreferences['engine'], string]

const ENGINES: Engine[] = [
  ['off', 'No AI, fixed rules only'],
  ['local', 'Local model on this PC'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key']
]

/** The owner's own subscriptions, offered only where this computer has them switched on. */
const OWN_PLANS: Engine[] = [
  ['claude', 'Claude, my plan'],
  ['chatgpt', 'ChatGPT, my plan'],
  ['antigravity', 'Google Antigravity, my plan']
]

export const enginesFor = (state: AgentState): Engine[] =>
  state.own_plans ? [...ENGINES, ...OWN_PLANS] : ENGINES

/** The section of Settings that the Agent screen links to. */
export const AI_AND_CHATS = 'ai-chats-heading'
