import { useEffect, useRef, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { SCREEN_META } from '../screens'
import { useAgent } from './agent-context'
import { AgentSettings } from './agent-settings'
import { AgentSteps } from './agent-steps'
import { ConfirmCards } from './confirm-cards'
import { STATUS_WORDS } from './status-words'

const ORIGIN = { owner: 'You', agent: 'Agent, for you', proactive: 'Agent, by itself' } as const
const time = (iso: string): string =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

function Chat(): React.JSX.Element {
  const { state, lines, busy, send, clearChat, openResult } = useAgent()
  const [draft, setDraft] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const meta = SCREEN_META.agent
  const stopped = state?.running === false

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' })
  }, [lines, busy])

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const message = draft.trim()
    if (!message) return
    setDraft('')
    if (!(await send(message))) setDraft((now) => now || message)
  }

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Chat</h2>
        {lines.length > 0 && (
          <Button variant="ghost" disabled={busy} onClick={() => void clearChat()}>
            Clear chat
          </Button>
        )}
      </div>
      <div
        role="log"
        aria-label="Chat with the agent"
        tabIndex={0}
        className="flex max-h-[28rem] flex-col gap-3 overflow-auto"
      >
        {lines.length === 0 && (
          <div>
            <p className="font-semibold">{meta.emptyTitle}</p>
            <p className="text-sm text-muted">{meta.emptyBody}</p>
          </div>
        )}
        {lines.map((line) =>
          line.from === 'owner' ? (
            <p key={line.id} className="self-end rounded-lg bg-surface-2 p-3 whitespace-pre-wrap">
              <span className="sr-only">You: </span>
              {line.text}
            </p>
          ) : line.from === 'player' ? (
            <div key={line.id} className="flex flex-col items-start gap-1 text-sm">
              <p>{line.text}</p>
              {line.results?.map((result, n) => (
                <Button
                  key={result.videoId}
                  variant="ghost"
                  className="h-auto justify-start text-left"
                  onClick={() => openResult(result)}
                >
                  {n + 1}. {result.title}
                </Button>
              ))}
            </div>
          ) : (
            <div key={line.id} className="flex flex-col gap-2">
              {line.turn.notice && <p className="text-sm text-muted">{line.turn.notice}</p>}
              <p className="whitespace-pre-wrap">
                <span className="sr-only">Agent: </span>
                {line.turn.reply}
              </p>
              <AgentSteps steps={line.turn.steps ?? []} />
              <p className="text-xs text-muted">
                {line.turn.source === 'ai' ? 'Answered with AI' : 'Answered without AI'}
              </p>
            </div>
          )
        )}
        {busy && (
          <p role="status" className="text-sm text-muted">
            Working…
          </p>
        )}
        <div ref={end} />
      </div>
      <ConfirmCards />
      <form onSubmit={(event) => void submit(event)} className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
          Message to the agent
          <input
            value={draft}
            maxLength={2000}
            autoComplete="off"
            disabled={stopped}
            onChange={(event) => setDraft(event.target.value)}
            className="min-h-10 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        <Button type="submit" variant="primary" disabled={busy || stopped || !draft.trim()}>
          {meta.primaryAction}
        </Button>
      </form>
    </Card>
  )
}

function ActivityLog(): React.JSX.Element {
  const { state, busy, undo } = useAgent()
  const log = state?.log ?? []
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">Activity log</h2>
      <p className="text-sm text-muted">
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
    </Card>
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
    <section className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{meta.label}</h1>
          <p className="mt-1 text-muted">{meta.description}</p>
          <p role="status" className="mt-2 text-sm">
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
      <Chat />
      <ActivityLog />
      {state && <AgentSettings key={state.revision} state={state} />}
    </section>
  )
}
