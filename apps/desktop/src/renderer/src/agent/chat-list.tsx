import { useEffect, useState } from 'react'
import { SquarePen } from 'lucide-react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { cn } from '../lib/utils'
import { useAgent } from './agent-context'

type Summary = components['schemas']['ChatSummary']
const SEARCH_MS = 200

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })

/** Every saved chat, newest first, with search in titles and messages. */
export function ChatList(): React.JSX.Element {
  const { chat, chatsRevision, newChat, openChat } = useAgent()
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

  return (
    <nav
      aria-label="Saved chats"
      className="flex w-60 shrink-0 flex-col gap-3 max-[1100px]:max-h-56 max-[1100px]:w-full"
    >
      <Button onClick={newChat}>
        <SquarePen aria-hidden size={16} />
        New chat
      </Button>
      <input
        type="search"
        aria-label="Search chats"
        placeholder="Search chats"
        value={query}
        maxLength={200}
        onChange={(event) => setQuery(event.target.value)}
        className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
      />
      {failed && <p className="text-sm text-danger">The saved chats could not be loaded.</p>}
      {chats?.length === 0 && (
        <p className="text-sm text-muted">
          {words ? 'No chat has these words.' : 'Your chats will be listed here.'}
        </p>
      )}
      <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto">
        {chats?.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              aria-current={item.id === chat?.id ? 'true' : undefined}
              onClick={() => void openChat(item.id)}
              className={cn(
                'flex min-h-10 w-full items-baseline justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm',
                item.id === chat?.id ? 'bg-surface-2 font-semibold' : 'hover:bg-surface'
              )}
            >
              <span className="truncate">{item.title || 'Untitled chat'}</span>
              <span className="shrink-0 text-xs text-muted">{day(item.updated_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
