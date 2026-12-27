import { useEffect, useState } from 'react'
import { Maximize2, Minimize2, PanelLeft, SquarePen } from 'lucide-react'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import type { AgentChatKey } from '../i18n/screens/agent-chat'
import { useFrame } from '../timer/distraction-free'
import { useAgent } from './agent-context'
import { ChatList } from './chat-list'
import { useChatText } from './chat-text'
import { ChatView } from './chat-view'
import { useChatList } from './use-chat-list'

const ORIGIN = { owner: 'byOwner', agent: 'byAgent', proactive: 'byItself' } as const
const PAGES = ['chat', 'upgrades', 'log'] as const
type Page = (typeof PAGES)[number]
const PAGE_WORDS: Record<Page, AgentChatKey> = { chat: 'chat', upgrades: 'upgrades', log: 'log' }

const time = (iso: string): string =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

function ActivityLog(): React.JSX.Element {
  const { state, busy, undo } = useAgent()
  const say = useChatText()
  const log = state?.log ?? []
  return (
    <div className="mx-auto w-full max-w-3xl pt-4">
      <h2 className="text-lg font-semibold">{say('log')}</h2>
      <p className="mt-1 mb-4 text-sm text-muted">{say('logHint')}</p>
      {log.length === 0 ? (
        <p className="text-sm">{say('logEmpty')}</p>
      ) : (
        <ul className="chat-log-list" aria-label={say('logList')}>
          {log.map((entry) => (
            <li key={entry.id}>
              <div className="min-w-0 flex-1">
                <p className="wrap-anywhere">
                  <span className="font-semibold">
                    {say(entry.status === 'waiting' ? 'asked' : entry.status)}
                  </span>{' '}
                  {entry.summary}
                </p>
                <p className="text-xs text-muted">
                  {entry.title}, {say(ORIGIN[entry.origin])}, {time(entry.at)}
                </p>
              </div>
              {entry.undoable && (
                <button
                  type="button"
                  className="chat-text-button"
                  disabled={busy}
                  aria-label={say('undoLog', { step: entry.summary })}
                  onClick={() => void undo(entry.id)}
                >
                  {say('undo')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function AgentScreen(): React.JSX.Element {
  const { state, lines, busy, error, refresh, control, newChat } = useAgent()
  const say = useChatText()
  const { t } = useLocale()
  const list = useChatList()
  const frame = useFrame()
  const FrameIcon = frame?.active ? Minimize2 : Maximize2
  const [page, setPage] = useState<Page>('chat')
  const inChat = page === 'chat'

  useEffect(() => {
    void refresh()
  }, [refresh])

  const status = !state
    ? say('loading')
    : !state.running
      ? say('stopped')
      : state.paused_until
        ? say('paused', { time: time(state.paused_until) })
        : state.ai_ready
          ? say('ready', { ai: state.destination ?? 'AI' })
          : [say('readyPlain'), state.ai_problem].filter(Boolean).join(' ')
  // While the message box holds Stop or Start, this one would only be a second copy.
  const inBox = inChat && (busy || !state?.running)

  return (
    <section
      className="chat-page"
      data-page={page}
      data-talk={lines.length > 0 || undefined}
      onKeyDown={(event) => event.key === 'Escape' && list.picked()}
    >
      <header className="chat-head">
        {inChat && (
          <>
            <button
              type="button"
              aria-label={say(list.open ? 'hideChats' : 'showChats')}
              title={say(list.open ? 'hideChats' : 'showChats')}
              aria-expanded={list.open}
              aria-controls={list.open ? 'agent-chats' : undefined}
              onClick={list.toggle}
              className="chat-icon"
            >
              <PanelLeft aria-hidden size={18} />
            </button>
            {!list.open && (
              <button
                type="button"
                aria-label={say('newChat')}
                title={say('newChat')}
                onClick={newChat}
                className="chat-icon"
              >
                <SquarePen aria-hidden size={17} />
              </button>
            )}
          </>
        )}
        <h1 className="mr-2 text-base font-semibold">{t('navAgent')}</h1>
        <div role="group" aria-label={say('pages')} className="chat-pages">
          {PAGES.map((id) => (
            <button key={id} type="button" aria-pressed={id === page} onClick={() => setPage(id)}>
              {say(PAGE_WORDS[id])}
            </button>
          ))}
        </div>
        <span className="ml-auto" />
        {state && !inBox && (
          <Button
            variant={state.running ? 'ghost' : 'secondary'}
            className="min-h-9 px-3"
            onClick={() => void control('PUT', '/agent/running', { running: !state.running })}
          >
            {say(state.running ? 'stop' : 'start')}
          </Button>
        )}
        {frame && (
          <button
            type="button"
            aria-label={say(frame.active ? 'leaveFullScreen' : 'fullScreen')}
            title={say(frame.active ? 'leaveFullScreen' : 'fullScreen')}
            onClick={frame.active ? frame.leave : frame.enter}
            className="chat-icon"
          >
            <FrameIcon aria-hidden size={17} />
          </button>
        )}
      </header>
      {error && (
        <p role="alert" className="chat-error sticky top-0 z-10 text-sm text-danger">
          {error}
        </p>
      )}
      {/* Kept while another page is open, so a half-written message is still there afterwards. */}
      <div className="chat-body" hidden={!inChat}>
        {list.open && <ChatList onPick={list.picked} />}
        {list.open && list.over && (
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={list.picked}
            className="chat-veil"
          />
        )}
        <ChatView status={status} />
      </div>
      {page === 'log' && <ActivityLog />}
    </section>
  )
}
