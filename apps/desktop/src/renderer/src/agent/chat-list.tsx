import { useEffect, useState } from 'react'
import { Search, SquarePen } from 'lucide-react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import type { AgentChatKey } from '../i18n/screens/agent-chat'
import { useAgent } from './agent-context'
import { dayOf } from './chat-day'
import { useChatText } from './chat-text'

type Summary = components['schemas']['ChatSummary']
const SEARCH_MS = 200

/** Every saved chat, newest first, with search in titles and messages. */
export function ChatList({ onPick }: { onPick: () => void }): React.JSX.Element {
  const { chat, chatsRevision, newChat, openChat } = useAgent()
  const say = useChatText()
  const [query, setQuery] = useState('')
  const [chats, setChats] = useState<Summary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const words = query.trim()

  useEffect(() => {
    let alive = true
    const id = window.setTimeout(
      () => {
        void api<{ chats: Summary[] }>('GET', `/agent/chats?q=${encodeURIComponent(words)}`)
          .then((found) => {
            if (!alive) return
            setChats(found.chats)
            setFailed(false)
          })
          .catch(() => alive && setFailed(true))
      },
      words ? SEARCH_MS : 0
    )
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [words, chatsRevision])

  const days: { day: AgentChatKey; chats: Summary[] }[] = []
  for (const item of chats ?? []) {
    const day = dayOf(item.updated_at)
    if (days.at(-1)?.day === day) days.at(-1)?.chats.push(item)
    else days.push({ day, chats: [item] })
  }

  return (
    <nav id="agent-chats" aria-label={say('savedChats')} className="chat-list">
      <button
        type="button"
        className="chat-row font-semibold"
        onClick={() => {
          newChat()
          onPick()
        }}
      >
        <SquarePen aria-hidden size={16} />
        {say('newChat')}
      </button>
      <label className="chat-search">
        <Search aria-hidden size={15} className="shrink-0 text-muted" />
        <input
          type="search"
          aria-label={say('searchChats')}
          placeholder={say('searchChats')}
          value={query}
          maxLength={200}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {failed && <p className="px-3 text-sm text-danger">{say('chatsFailed')}</p>}
      {chats?.length === 0 && (
        <p className="px-3 text-sm text-muted">{say(words ? 'noMatch' : 'noChats')}</p>
      )}
      <div className="chat-days">
        {days.map(({ day, chats: items }, i) => (
          <section key={`${day}${i}`} aria-label={say(day)}>
            <h3 className="px-3 pt-3 pb-1 text-xs text-muted">{say(day)}</h3>
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === chat?.id ? 'true' : undefined}
                    title={item.title}
                    onClick={() => void openChat(item.id).then((ok) => ok && onPick())}
                    className="chat-row"
                  >
                    <span className="truncate">{item.title || say('untitled')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  )
}
