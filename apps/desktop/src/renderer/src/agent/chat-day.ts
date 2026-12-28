import type { AgentChatKey } from '../i18n/screens/agent-chat'

const midnight = (at: Date): number =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()

/** The heading a chat stands under; days are counted by the calendar of this PC. */
export function dayOf(iso: string, now = new Date()): AgentChatKey {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return 'older'
  // Rounded, because a day with a clock change is not 24 hours long.
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days <= 7 ? 'week' : 'older'
}
