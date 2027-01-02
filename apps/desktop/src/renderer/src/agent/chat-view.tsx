import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Download,
  FileText,
  Paperclip,
  PencilLine,
  Play,
  RotateCcw,
  Settings2,
  Square,
  Trash2,
  X
} from 'lucide-react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { STARTERS } from '../i18n/screens/agent-chat'
import { download } from '../lib/download'
import { useAgent, type AgentPreferences, type AgentTurn, type ChatFile } from './agent-context'
import { AgentSteps } from './agent-steps'
import { AnswerText } from './answer-text'
import { useChatText } from './chat-text'
import { ConfirmCards } from './confirm-cards'
import { ConsentBox } from './consent-box'
import { CopyButton } from './copy-button'
import { AI_AND_CHATS, ENGINE_WORDS, enginesFor } from './engines'

type Schemas = components['schemas']
const size = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`

async function saveCopy(file: ChatFile): Promise<void> {
  const found = await api<Schemas['ChatFileContent']>('GET', `/agent/files/${file.id}`)
  const bytes = Uint8Array.from(atob(found.base64), (c) => c.charCodeAt(0))
  download(found.name, [bytes], found.media_type)
}

function SentFiles({ files }: { files: ChatFile[] }): React.JSX.Element {
  const say = useChatText()
  const [failed, setFailed] = useState(false)
  return (
    <span className="mt-2 flex flex-wrap gap-2">
      {files.map((file) => (
        <button
          key={file.id}
          type="button"
          aria-label={say('saveCopy', { name: file.name })}
          onClick={() => {
            setFailed(false)
            saveCopy(file).catch(() => setFailed(true))
          }}
          className="chat-file"
        >
          <FileText aria-hidden size={14} className="shrink-0" />
          <span className="truncate">{file.name}</span>
          <span className="shrink-0 text-muted">{size(file.bytes)}</span>
        </button>
      ))}
      {failed && <span className="text-xs text-danger">{say('fileFailed')}</span>}
    </span>
  )
}

function ChatHeader(): React.JSX.Element {
  const { chat, busy, renameChat, deleteChat } = useAgent()
  const say = useChatText()
  const [name, setName] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!chat?.title) return <h2 className="sr-only">{say('newChat')}</h2>

  const exportChat = async (): Promise<void> => {
    setFailed(false)
    try {
      const out = await api<Schemas['ChatExport']>('GET', `/agent/chats/${chat.id}/export`)
      download(out.filename, [out.text], 'text/markdown;charset=utf-8')
    } catch {
      setFailed(true)
    }
  }
  if (name !== null)
    return (
      <form
        className="chat-title"
        onSubmit={(event) => {
          event.preventDefault()
          void renameChat(name).then((ok) => ok && setName(null))
        }}
      >
        <input
          autoFocus
          aria-label={say('chatName')}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && setName(null)}
          className="min-h-9 min-w-40 flex-1 rounded-lg border border-line bg-app-bg px-3 text-sm"
        />
        <button type="submit" className="chat-text-button" disabled={!name.trim()}>
          {say('saveName')}
        </button>
        <button type="button" className="chat-text-button" onClick={() => setName(null)}>
          {say('cancel')}
        </button>
      </form>
    )
  if (asking)
    return (
      <div role="group" aria-label={say('deleteGroup')} className="chat-title flex-wrap">
        <span className="min-w-0 flex-1 text-sm">{say('deleteAsk')}</span>
        <Button
          variant="danger"
          className="min-h-9"
          onClick={() => void deleteChat(chat.id).then(() => setAsking(false))}
        >
          {say('deleteYes')}
        </Button>
        <Button className="min-h-9" onClick={() => setAsking(false)}>
          {say('deleteNo')}
        </Button>
      </div>
    )
  const tools = [
    ['rename', PencilLine, () => setName(chat.title), false],
    ['saveAsFile', Download, () => void exportChat(), false],
    ['delete', Trash2, () => setAsking(true), busy]
  ] as const
  return (
    <div className="chat-title">
      <h2 title={chat.title} className="min-w-0 truncate text-sm font-semibold">
        {chat.title}
      </h2>
      <div className="flex shrink-0">
        {tools.map(([key, Icon, run, disabled]) => (
          <button
            key={key}
            type="button"
            aria-label={say(key)}
            title={say(key)}
            disabled={disabled}
            onClick={run}
            className="chat-icon"
          >
            <Icon aria-hidden size={15} />
          </button>
        ))}
      </div>
      {failed && <p className="text-xs text-danger">{say('exportFailed')}</p>}
    </div>
  )
}

const greeting = (hour: number): 'morning' | 'afternoon' | 'evening' =>
  hour >= 4 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening'

/** Asking again must not do something twice, so it is offered only when nothing was changed or waits. */
const repeatable = ({ steps = [], effects = [] }: AgentTurn): boolean =>
  steps.length === 0 && effects.length === 0

function Answer({ turn, again }: { turn: AgentTurn; again?: () => void }): React.JSX.Element {
  const say = useChatText()
  const steps = turn.steps ?? []
  const ai = turn.source === 'ai'
  // Without AI the answer is often the result of the one step, which stands right below.
  const said = steps.length === 1 && steps[0].summary === turn.reply
  return (
    <>
      {turn.notice && <p className="text-sm text-muted">{turn.notice}</p>}
      <span className="sr-only">{say('agent')}</span>
      {!said &&
        (ai ? (
          <AnswerText text={turn.reply} />
        ) : (
          <p className="answer wrap-anywhere whitespace-pre-wrap">{turn.reply}</p>
        ))}
      <AgentSteps steps={steps} open={!ai} />
      <div className="chat-under">
        <CopyButton text={turn.reply} label="copy" />
        {again && (
          <button
            type="button"
            aria-label={say('again')}
            title={say('again')}
            onClick={again}
            className="chat-icon"
          >
            <RotateCcw aria-hidden size={15} />
          </button>
        )}
        <span className="ml-1 text-xs text-muted">
          {ai ? say('answeredBy', { model: turn.model ?? 'AI' }) : say('answeredPlain')}
        </span>
      </div>
    </>
  )
}

function Messages(): React.JSX.Element {
  const { state, chat, lines, busy, send, showEarlier, openResult } = useAgent()
  const say = useChatText()
  const log = useRef<HTMLDivElement>(null)
  const [away, setAway] = useState(false)
  const last = lines.at(-1)
  const asked = lines.at(-2)
  const newest = last?.id

  const look = (): void => {
    const box = log.current
    if (box) setAway(box.scrollHeight - box.scrollTop - box.clientHeight > 80)
  }
  // A new answer is read from its question on; a saved chat opens at its end.
  useEffect(() => {
    const box = log.current
    if (!box || newest === undefined) return
    const rows = box.querySelectorAll<HTMLElement>('[data-from]')
    const end = rows[rows.length - 1]
    const before = rows[rows.length - 2]
    const start = end?.dataset.from === 'agent' && before?.dataset.from === 'owner' ? before : end
    box.scrollTop = newest < 0 && start ? start.offsetTop - 12 : box.scrollHeight
    look()
  }, [newest])

  const canAsk =
    !busy &&
    state?.running &&
    !state.pending?.length &&
    !chat?.switch &&
    !chat?.waiting_files?.length &&
    asked?.from === 'owner' &&
    !asked.files?.length &&
    last?.from === 'agent'
  const again = canAsk && repeatable(last.turn) ? () => void send(asked.text) : undefined

  return (
    <div className="chat-log-box">
      <div
        ref={log}
        role="log"
        aria-label={say('chatLog')}
        tabIndex={0}
        onScroll={look}
        className="chat-log"
      >
        {chat?.earlier && (
          <button
            type="button"
            className="chat-text-button self-center"
            onClick={() => void showEarlier()}
          >
            {say('earlier')}
          </button>
        )}
        {lines.length === 0 && (
          <div className="chat-greeting">
            <div aria-hidden className="chat-emblem" />
            <p>{say(greeting(new Date().getHours()))}</p>
            <p>{say('greetingBody')}</p>
          </div>
        )}
        {lines.map((line) =>
          line.from === 'owner' ? (
            <div key={line.id} data-from="owner" className="chat-owner">
              <span className="sr-only">{say('you')}</span>
              {line.text}
              {line.files && line.files.length > 0 && <SentFiles files={line.files} />}
            </div>
          ) : line.from === 'player' ? (
            <div
              key={line.id}
              data-from="player"
              className="flex flex-col items-start gap-1 text-sm"
            >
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
            <div key={line.id} data-from="agent" className="chat-answer">
              <Answer turn={line.turn} again={line === last ? again : undefined} />
            </div>
          )
        )}
        {busy && lines.length > 0 && (
          <p role="status" className="chat-working">
            {say('working')}
          </p>
        )}
      </div>
      {away && (
        <button
          type="button"
          aria-label={say('newest')}
          title={say('newest')}
          onClick={() => log.current && (log.current.scrollTop = log.current.scrollHeight)}
          className="chat-newest"
        >
          <ArrowDown aria-hidden size={17} />
        </button>
      )}
    </div>
  )
}

function ModelPicker(): React.JSX.Element | null {
  const { state, busy, control } = useAgent()
  const say = useChatText()
  if (!state) return null
  return (
    <span className="chat-model">
      <select
        aria-label={say('whichAi')}
        disabled={busy}
        value={state.preferences.engine}
        onChange={(event) =>
          void control('PUT', '/agent/preferences', {
            ...state.preferences,
            engine: event.target.value as AgentPreferences['engine'],
            expected_revision: state.revision
          })
        }
      >
        {enginesFor(state).map(([id, label]) => {
          const key = ENGINE_WORDS[id]
          return (
            <option key={id} value={id}>
              {key ? say(key) : label}
            </option>
          )
        })}
      </select>
      <ChevronDown aria-hidden size={14} />
    </span>
  )
}

type Queued = { id: number; message: string; carry?: boolean; chatId: string | null }

function Composer(): React.JSX.Element {
  const { state, chat, busy, send, attach, detach, control } = useAgent()
  const say = useChatText()
  const [draft, setDraft] = useState('')
  /** Messages typed while a reply is on its way: shown, removable, sent in order after it. */
  const [queued, setQueued] = useState<Queued[]>([])
  const nextQueued = useRef(1)
  const draining = useRef(false)
  /** The chat and AI the owner said yes for; any other pair starts at no. */
  const [carryFor, setCarryFor] = useState<string | null>(null)
  const [adding, setAdding] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const stopped = state?.running === false
  const files = chat?.waiting_files ?? []
  const change = chat?.switch ?? null
  // Right after a change of AI the question on screen is still about the old one.
  const asked =
    chat && change && change.destination === state?.destination
      ? `${chat.id} ${change.destination}`
      : null
  const carry = asked !== null && carryFor === asked
  const cannotSend = busy || stopped || adding > 0 || !draft.trim()

  const submit = async (): Promise<void> => {
    const message = draft.trim()
    if (!message || stopped) return
    // Busy is not a reason to drop the owner's words: queue them in view instead.
    if (busy || adding > 0) {
      setQueued((old) => [
        ...old,
        {
          id: nextQueued.current++,
          message,
          carry: change ? carry : undefined,
          chatId: chat?.id ?? null
        }
      ])
      setDraft('')
      return
    }
    setDraft('')
    const ok = await send(message, change ? carry : undefined, 'composer')
    if (ok) setCarryFor(null)
    else setDraft((now) => now || message)
  }

  // Send queued messages one at a time, in order, only into the chat they were typed in.
  useEffect(() => {
    const first = queued[0]
    if (!first || busy || stopped || adding > 0 || draining.current) return
    if (first.chatId !== null && first.chatId !== chat?.id) return
    draining.current = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the queue drains when busy ends
    setQueued((old) => old.slice(1))
    void send(first.message, first.carry, 'composer').then((ok) => {
      draining.current = false
      if (ok) setCarryFor(null)
      // A failed queued message goes back to the box, with the error already in view.
      else setDraft((now) => now || first.message)
    })
  }, [queued, busy, stopped, adding, chat?.id, send])
  const add = async (chosen: Iterable<File>): Promise<void> => {
    for (const file of chosen) {
      setAdding((n) => n + 1)
      const ok = await attach(file)
      setAdding((n) => n - 1)
      if (!ok) return
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault()
        if (!stopped) void add(Array.from(event.dataTransfer.files))
      }}
      className="chat-box"
    >
      <ConsentBox onlyWhenNeeded />
      {change && (
        <fieldset className="flex flex-col gap-1 rounded-lg border border-line p-3 text-sm">
          <legend className="px-1 font-semibold">{say('carryTitle')}</legend>
          <p className="text-muted">{say('carryAsk', { ai: change.destination })}</p>
          <label className="flex min-h-8 items-center gap-2">
            <input type="radio" name="carry" checked={!carry} onChange={() => setCarryFor(null)} />
            {say('carryNo')}
          </label>
          <label className="flex min-h-8 items-center gap-2">
            <input type="radio" name="carry" checked={carry} onChange={() => setCarryFor(asked)} />
            {say('carryYes', {
              messages:
                change.messages === 1 ? say('oneMessage') : say('messages', { n: change.messages }),
              files: change.files === 1 ? say('oneFile') : say('files', { n: change.files })
            })}
          </label>
        </fieldset>
      )}
      {(files.length > 0 || adding > 0) && (
        <ul aria-label={say('filesToSend')} className="flex flex-wrap gap-2">
          {files.map((file) => (
            <li key={file.id} className="chat-file">
              <FileText aria-hidden size={14} className="shrink-0" />
              <span className="truncate">{file.name}</span>
              <span className="shrink-0 text-muted">{size(file.bytes)}</span>
              <button
                type="button"
                aria-label={say('removeFile', { name: file.name })}
                disabled={busy}
                onClick={() => void detach(file)}
                className="flex min-h-8 min-w-8 items-center justify-center"
              >
                <X aria-hidden size={14} />
              </button>
            </li>
          ))}
          {adding > 0 && (
            <li role="status" className="text-xs text-muted">
              {say('readingFile')}
            </li>
          )}
        </ul>
      )}
      {queued.length > 0 && (
        <ul aria-label={say('queued')} className="flex flex-col gap-1">
          {queued.map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-1 text-sm text-muted"
            >
              <span className="shrink-0 text-xs font-semibold">{say('queued')}</span>
              <span className="min-w-0 flex-1 truncate">{item.message}</span>
              <button
                type="button"
                aria-label={say('takeBackQueued', { message: item.message })}
                title={say('takeBackQueued', { message: item.message })}
                onClick={() => setQueued((old) => old.filter((q) => q.id !== item.id))}
                className="flex min-h-8 min-w-8 shrink-0 items-center justify-center"
              >
                <X aria-hidden size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        aria-label={say('message')}
        placeholder={say(busy ? 'placeholderBusy' : 'placeholder')}
        rows={1}
        value={draft}
        maxLength={4000}
        disabled={stopped}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter also ends a Hindi or other composed word; that must not send.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void submit()
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          aria-label={say('filesInput')}
          accept=".pdf,.txt,.md,.csv"
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? [])
            event.target.value = ''
            void add(chosen)
          }}
        />
        <button
          type="button"
          aria-label={say('attach')}
          title={say('attach')}
          disabled={stopped || busy || adding > 0}
          onClick={() => picker.current?.click()}
          className="chat-icon"
        >
          <Paperclip aria-hidden size={18} />
        </button>
        <ModelPicker />
        <Link
          to="/settings"
          state={{ section: AI_AND_CHATS }}
          aria-label={say('settings')}
          title={say('settings')}
          className="chat-icon"
        >
          <Settings2 aria-hidden size={18} />
        </Link>
        {stopped ? (
          <button
            type="button"
            className="chat-send chat-start"
            onClick={() => void control('PUT', '/agent/running', { running: true })}
          >
            <Play aria-hidden size={15} />
            {say('start')}
          </button>
        ) : busy ? (
          <>
            {draft.trim() && (
              <button
                type="submit"
                aria-label={say('queue')}
                title={say('queue')}
                className="chat-send"
              >
                <ArrowUp aria-hidden size={18} />
              </button>
            )}
            <button
              type="button"
              aria-label={say('stop')}
              title={say('stop')}
              className="chat-send"
              style={draft.trim() ? { marginLeft: 0 } : undefined}
              onClick={() => void control('PUT', '/agent/running', { running: false })}
            >
              <Square aria-hidden size={13} fill="currentColor" />
            </button>
          </>
        ) : (
          <button
            type="submit"
            aria-label={say('send')}
            title={say('send')}
            className="chat-send"
            disabled={cannotSend}
          >
            <ArrowUp aria-hidden size={18} />
          </button>
        )}
      </div>
    </form>
  )
}

function Starters(): React.JSX.Element {
  const { state, busy, send } = useAgent()
  const say = useChatText()
  return (
    <ul aria-label={say('starters')} className="chat-starters">
      {STARTERS.map(({ label, message }) => (
        <li key={label}>
          <button
            type="button"
            disabled={busy || !state?.running}
            onClick={() => void send(message)}
          >
            {say(label)}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function ChatView({
  status,
  covered = false
}: {
  status: string
  /** The saved chats lie over this chat in a small window: nothing under them takes the keyboard. */
  covered?: boolean
}): React.JSX.Element {
  const { state, chat, lines } = useAgent()
  const fresh = lines.length === 0
  return (
    <div className="chat-view" data-fresh={fresh || undefined} inert={covered}>
      <ChatHeader key={chat?.id ?? 'new'} />
      <Messages />
      <div className="chat-foot">
        <ConfirmCards />
        <Composer />
        {fresh && !chat?.waiting_files?.length && !chat?.switch && <Starters />}
        <p role="status" data-running={state?.running} className="chat-status">
          {status}
        </p>
      </div>
    </div>
  )
}
