import { useState } from 'react'
import { addTelegramChannel, getTelegramChats, type TelegramChat } from '../api/telegram'
import { Button } from '../components/ui/button'
import type { Run } from './telegram-card'

/** Channels and groups the account is already in. */
export function ChannelPicker({ run }: { run: Run }): React.JSX.Element {
  const [chats, setChats] = useState<TelegramChat[] | null>(null)
  const [filter, setFilter] = useState('')

  if (!chats)
    return (
      <Button onClick={() => run(async () => setChats(await getTelegramChats()))}>
        Pick from my Telegram
      </Button>
    )
  const shown = chats.filter((c) => c.title.toLowerCase().includes(filter.trim().toLowerCase()))
  return (
    <div className="w-full rounded-lg border border-line p-3 text-sm">
      <div className="flex items-end gap-2">
        <label className="flex-1">
          Filter your channels
          <input
            className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-fg"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <Button onClick={() => setChats(null)}>Close list</Button>
      </div>
      <ul aria-label="Channels in your Telegram" className="mt-2 max-h-72 overflow-y-auto">
        {shown.map((c) => (
          <li
            key={c.id}
            className="flex items-center justify-between gap-4 border-b border-line py-2 last:border-0"
          >
            <span className="min-w-0 break-words">
              {c.title} <span className="text-muted">{c.kind === 'group' && '(group)'}</span>
            </span>
            {c.protected ? (
              <span className="shrink-0 text-muted">Saving not allowed</span>
            ) : c.added ? (
              <span className="shrink-0 text-muted">Added</span>
            ) : (
              <Button
                aria-label={`Add ${c.title}`}
                onClick={() =>
                  run(async () => {
                    const next = await addTelegramChannel(c.id)
                    setChats(
                      (now) => now && now.map((x) => (x.id === c.id ? { ...x, added: true } : x))
                    )
                    return next
                  })
                }
              >
                Add
              </Button>
            )}
          </li>
        ))}
        {shown.length === 0 && <li className="py-2 text-muted">No channel matches.</li>}
      </ul>
    </div>
  )
}
