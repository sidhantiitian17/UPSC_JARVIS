import { useLocale } from '../i18n/locale-context'
import { AGENT_CHAT_MESSAGES, type AgentChatKey } from '../i18n/screens/agent-chat'
import { screenText } from '../i18n/screens/types'

export type ChatText = (key: AgentChatKey, vars?: Record<string, string | number>) => string

/** The Agent screen's own words in the owner's language. */
export function useChatText(): ChatText {
  const { locale } = useLocale()
  return (key, vars) => screenText(AGENT_CHAT_MESSAGES, locale, key, vars)
}
