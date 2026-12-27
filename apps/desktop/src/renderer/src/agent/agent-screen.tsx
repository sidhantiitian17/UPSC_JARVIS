import { useEffect } from 'react'
import { Button } from '../components/ui/button'
import { SCREEN_META } from '../screens'
import { useAgent } from './agent-context'
import { ChatList } from './chat-list'
import { ChatView } from './chat-view'
import { STATUS_WORDS } from './status-words'

const ORIGIN = { owner: 'You', agent: 'Agent, for you', proactive: 'Agent, by itself' } as const
const time = (iso: string): string =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

function ActivityLog(): React.JSX.Element {
  const { state, busy, undo } = useAgent()
  const log = state?.log ?? []
  return (
    <details className="rounded-lg border border-line bg-surface p-3">
      <summary className="min-h-8 cursor-pointer font-semibold">Activity log</summary>
      <p className="my-2 text-sm text-muted">
        Every step on this PC, newest first. Delete it in Settings with “AI cache and usage log”.
      </p>
      {log.length === 0 ? (
        <p className="text-sm">No steps yet.</p>
      ) : (
        <ul className="flex max-h-96 flex-col gap-2 overflow-auto" aria-label="Agent activity">
          {log.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm"
            >
              <div className="min-w-0">
                <p className="break-words">
                  <span className="font-semibold">
                    {entry.status === 'waiting' ? 'Asked' : STATUS_WORDS[entry.status]}
                  </span>{' '}
                  · {entry.summary}
                </p>
                <p className="text-xs text-muted">
                  {entry.title} · {ORIGIN[entry.origin]} · {time(entry.at)}
                </p>
              </div>
              {entry.undoable && (
                <Button
                  disabled={busy}
                  aria-label={`Undo from log: ${entry.summary}`}
                  onClick={() => void undo(entry.id)}
                >
                  Undo
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}

export function AgentScreen(): React.JSX.Element {
  const { state, error, refresh, control } = useAgent()
  const meta = SCREEN_META.agent

  useEffect(() => {
    void refresh()
  }, [refresh])

  const status = !state
    ? 'Loading…'
    : !state.running
      ? 'Stopped. Nothing runs until you start it.'
      : state.paused_until
        ? `Suggestions paused until ${time(state.paused_until)}. Chat still works.`
        : state.ai_ready
          ? `Ready, using ${state.destination}.`
          : `Ready with fixed rules, no AI.${state.ai_problem ? ` ${state.ai_problem}` : ''}`

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{meta.label}</h1>
          <p role="status" className="mt-1 text-sm text-muted">
            {status}
          </p>
        </div>
        {state && (
          <Button
            variant={state.running ? 'danger' : 'secondary'}
            onClick={() => void control('PUT', '/agent/running', { running: !state.running })}
          >
            {state.running ? 'Stop agent' : 'Start agent'}
          </Button>
        )}
      </header>
      {error && (
        <p
          role="alert"
          className="sticky top-0 z-10 rounded-lg border border-line bg-surface p-3 text-sm text-danger"
        >
          {error}
        </p>
      )}
      <div className="flex h-[calc(100vh-10rem-var(--band,0px))] min-h-[28rem] gap-6 max-[1100px]:h-auto max-[1100px]:flex-col">
        <ChatList />
        <ChatView />
      </div>
      <ActivityLog />
    </section>
  )
}
