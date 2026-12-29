import { useEffect, useState } from 'react'
import {
  addTelegramChannel,
  getTelegramSearch,
  searchTelegram,
  type TelegramSearch
} from '../api/telegram'
import { Button } from '../components/ui/button'
import type { Run } from './telegram-card'

const POLL_MS = 2000
const LEFT_OUT: Record<string, string> = {
  inactive: 'inactive',
  spam: 'spam or adverts',
  piracy: 'copied or paid course material',
  off_topic: 'not about this topic',
  doubtful: 'doubtful',
  protected: 'saving not allowed',
  ai: 'refused by the AI check'
}

export function ChannelFinder({ run, blocked }: { run: Run; blocked: boolean }): React.JSX.Element {
  const [topic, setTopic] = useState('')
  const [search, setSearch] = useState<TelegramSearch | null>(null)
  const running = search?.state === 'running'

  useEffect(() => {
    let alive = true
    const load = (): void => {
      getTelegramSearch().then(
        (next) => alive && setSearch(next),
        () => undefined
      )
    }
    if (!running) {
      load()
      return () => void (alive = false)
    }
    const timer = window.setInterval(load, POLL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [running])

  const left = Object.entries(search?.left_out ?? {})

  return (
    <section aria-label="Find channels" className="flex flex-col gap-2">
      <h3 className="font-semibold">Find channels for a topic</h3>
      <p className="text-sm text-muted">
        Searches public channels with your account and reads their recent posts. Jarvis never joins
        a channel. Only clearly useful ones are shown. If study AI is on, it also reads that public
        text, and can only leave channels out.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => setSearch(await searchTelegram(topic)))
        }}
      >
        <label className="min-w-48 flex-1 text-sm">
          Topic
          <input
            className="mt-1 block min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3 text-fg"
            required
            minLength={2}
            maxLength={60}
            placeholder="Polity, Sociology, current affairs…"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
        </label>
        <Button type="submit" disabled={running || blocked}>
          Find channels
        </Button>
      </form>
      {search && (
        <div className="text-sm">
          <p role="status">
            {running
              ? search.total
                ? `Reading ${search.checked} of ${search.total} channels for “${search.topic}”. This is slow on purpose.`
                : `Searching for “${search.topic}”…`
              : search.results.length
                ? `${search.results.length} for “${search.topic}”`
                : `No channel for “${search.topic}” was clearly good enough.`}
          </p>
          {search.message && <p className="text-warning">{search.message}</p>}
          <ul aria-label="Found channels">
            {search.results.map((c) => (
              <li
                key={c.id}
                className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-0"
              >
                <div className="min-w-0 break-words">
                  <p className="font-semibold">
                    {c.title}{' '}
                    {c.username && <span className="font-normal text-muted">@{c.username}</span>}
                  </p>
                  <p>{c.reason}</p>
                  <p className="text-muted">
                    {c.members.toLocaleString()} subscribers · last post{' '}
                    {new Date(c.last_post_at).toLocaleDateString()}
                  </p>
                  {c.about && <p className="text-muted">Says about itself: {c.about}</p>}
                </div>
                {c.added ? (
                  <span className="shrink-0 text-muted">Added</span>
                ) : (
                  <Button
                    aria-label={`Add ${c.title} without joining`}
                    onClick={() =>
                      run(async () => {
                        const next = await addTelegramChannel(c.id)
                        setSearch(await getTelegramSearch())
                        return next
                      })
                    }
                  >
                    Add
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {!running && left.length > 0 && (
            <p className="text-muted">
              Left out: {left.map(([why, n]) => `${n} ${LEFT_OUT[why] ?? why}`).join(', ')}.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
