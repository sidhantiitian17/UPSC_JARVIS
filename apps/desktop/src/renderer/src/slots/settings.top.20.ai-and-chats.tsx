import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAgent } from '../agent/agent-context'
import { AgentSettings } from '../agent/agent-settings'
import { AI_AND_CHATS } from '../agent/engines'
import { OwnPlansCard } from '../agent/own-plans-card'
import { SavedChatsCard } from '../agent/saved-chats-card'

/** The one place for which AI the agent uses, what may be sent to it, and the saved chats. */
export default function AiAndChats(): React.JSX.Element {
  const { state, error, refresh } = useAgent()
  const { state: from } = useLocation()
  const here = useRef<HTMLElement>(null)
  const asked = (from as { section?: string } | null)?.section === AI_AND_CHATS
  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (asked) here.current?.scrollIntoView?.({ block: 'start' })
  }, [asked])
  return (
    <section ref={here} aria-labelledby={AI_AND_CHATS} className="flex max-w-3xl flex-col gap-4">
      <header className="border-l-4 border-accent py-1 pl-4">
        <h2 id={AI_AND_CHATS} className="text-2xl font-semibold">
          AI accounts and chats
        </h2>
        <p className="mt-1 max-w-prose text-sm text-muted">
          Which AI answers in the agent chat, what it may get, and the chats saved in this app.
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded-lg border border-line p-3 text-sm text-danger">
          {error}
        </p>
      )}
      {state && state.own_plans.length > 0 && <OwnPlansCard />}
      {state && <AgentSettings key={state.revision} state={state} />}
      <SavedChatsCard />
    </section>
  )
}
