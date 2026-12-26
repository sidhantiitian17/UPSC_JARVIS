import type { AgentPreferences } from './agent-context'

export const ENGINES: [AgentPreferences['engine'], string][] = [
  ['off', 'No AI, fixed rules only'],
  ['local', 'Local model on this PC'],
  ['router', 'My AI router (free models)'],
  ['omniroute', 'OmniRoute'],
  ['gemini', 'Google Gemini key']
]

/** The section of Settings that the Agent screen links to. */
export const AI_AND_CHATS = 'ai-chats-heading'
