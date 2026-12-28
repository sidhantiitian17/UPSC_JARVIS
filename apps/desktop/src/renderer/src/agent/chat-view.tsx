import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Paperclip, X } from 'lucide-react'
import type { components } from '@jarvis/shared'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { download } from '../lib/download'
import { SCREEN_META } from '../screens'
import { useAgent, type AgentPreferences, type ChatFile } from './agent-context'
import { AgentSteps } from './agent-steps'
import { ConfirmCards } from './confirm-cards'
import { ConsentBox } from './consent-box'
import { AI_AND_CHATS, enginesFor } from './engines'

type Schemas = components['schemas']
const meta = SCREEN_META.agent
const size = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

async function saveCopy(file: ChatFile): Promise<void> {
  const found = await api<Schemas['ChatFileContent']>('GET', `/agent/files/${file.id}`)
  const bytes = Uint8Array.from(atob(found.base64), (c) => c.charCodeAt(0))
  download(found.name, [bytes], found.media_type)
}

function SentFiles({ files }: { files: ChatFile[] }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  return (
    <span className="mt-2 flex flex-wrap gap-2">
      {files.map((file) => (
        <button
          key={file.id}
          type="button"
          aria-label={`Save a copy of ${file.name}`}
          onClick={() => {
            setFailed(false)
            saveCopy(file).catch(() => setFailed(true))
          }}
          className="flex min-h-8 max-w-full items-center gap-2 rounded-lg border border-line px-2 text-xs"
        >
          <FileText aria-hidden size={14} className="shrink-0" />
          <span className="truncate">{file.name}</span>
          <span className="shrink-0 text-muted">{size(file.bytes)}</span>
        </button>
      ))}
      {failed && <span className="text-xs text-danger">The file could not be opened.</span>}
    </span>
  )
}

function ChatHeader(): React.JSX.Element {
  const { chat, busy, renameChat, deleteChat } = useAgent()
  const [name, setName] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!chat?.title) return <h2 className="text-lg font-semibold">New chat</h2>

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
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void renameChat(name).then((ok) => ok && setName(null))
        }}
      >
        <input
          autoFocus
          aria-label="Chat name"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className="min-h-10 min-w-48 flex-1 rounded-lg border border-line bg-app-bg px-3"
        />
        <Button type="submit" disabled={!name.trim()}>
          Save name
        </Button>
        <Button variant="ghost" onClick={() => setName(null)}>
          Cancel
        </Button>
      </form>
    )
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 truncate text-lg font-semibold">{chat.title}</h2>
      {asking ? (
        <div
          role="group"
          aria-label="Delete this chat"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-sm">Delete this chat and its files for good?</span>
          <Button
            variant="danger"
            onClick={() => void deleteChat(chat.id).then(() => setAsking(false))}
          >
            Yes, delete
          </Button>
          <Button onClick={() => setAsking(false)}>Keep it</Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" onClick={() => setName(chat.title)}>
            Rename
          </Button>
          <Button variant="ghost" onClick={() => void exportChat()}>
            Save as file
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAsking(true)}>
            Delete
          </Button>
        </div>
      )}
      {failed && <p className="text-sm text-danger">The chat could not be saved as a file.</p>}
    </div>
  )
}

function Messages(): React.JSX.Element {
  const { chat, lines, busy, showEarlier, openResult } = useAgent()
  const end = useRef<HTMLDivElement>(null)
  const newest = lines.at(-1)?.id

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' })
  }, [newest, busy])

  return (
    <div
      role="log"
      aria-label="Chat with the agent"
      tabIndex={0}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto rounded-lg p-1"
    >
      {chat?.earlier && (
        <Button variant="ghost" className="self-center" onClick={() => void showEarlier()}>
          Show earlier messages
        </Button>
      )}
      {lines.length === 0 && (
        <div className="m-auto max-w-prose text-center">
          <p className="font-semibold">{meta.emptyTitle}</p>
          <p className="text-sm text-muted">{meta.emptyBody}</p>
        </div>
      )}
      {lines.map((line) =>
        line.from === 'owner' ? (
          <div
            key={line.id}
            className="max-w-[85%] self-end rounded-lg bg-surface-2 p-3 break-words whitespace-pre-wrap"
          >
            <span className="sr-only">You: </span>
            {line.text}
            {line.files && line.files.length > 0 && <SentFiles files={line.files} />}
          </div>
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
          <div key={line.id} className="flex max-w-prose flex-col gap-2">
            {line.turn.notice && <p className="text-sm text-muted">{line.turn.notice}</p>}
            <p className="break-words whitespace-pre-wrap">
              <span className="sr-only">Agent: </span>
              {line.turn.reply}
            </p>
            <AgentSteps steps={line.turn.steps ?? []} />
            <p className="text-xs text-muted">
              {line.turn.source === 'ai'
                ? `Answered by ${line.turn.model ?? 'AI'}`
                : 'Answered without AI'}
            </p>
          </div>
        )
      )}
      {busy && (
        <p role="status" className="text-sm text-muted">
          Working…
        </p>
      )}
      {/* The message box floats over the end when notices push the chat down. */}
      <div ref={end} className="scroll-mb-52" />
    </div>
  )
}

function ModelPicker(): React.JSX.Element | null {
  const { state, busy, control } = useAgent()
  if (!state) return null
  return (
    <select
      aria-label="AI for this chat"
      disabled={busy}
      value={state.preferences.engine}
      onChange={(event) =>
        void control('PUT', '/agent/preferences', {
          ...state.preferences,
          engine: event.target.value as AgentPreferences['engine'],
          expected_revision: state.revision
        })
      }
      className="min-h-10 rounded-lg border border-line bg-app-bg px-3 text-sm"
    >
      {enginesFor(state).map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  )
}

function Composer(): React.JSX.Element {
  const { state, chat, busy, send, attach, detach } = useAgent()
  const [draft, setDraft] = useState('')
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
    if (!message || cannotSend) return
    setDraft('')
    const ok = await send(message, change ? carry : undefined)
    if (ok) setCarryFor(null)
    else setDraft((now) => now || message)
  }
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
      // Stays in view when notices above push the chat down.
      className="sticky bottom-0 z-10 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3"
    >
      <ConsentBox onlyWhenNeeded />
      {change && (
        <fieldset className="flex flex-col gap-1 rounded-lg border border-line p-3 text-sm">
          <legend className="px-1 font-semibold">Earlier part of this chat</legend>
          <p className="text-muted">What may {change.destination} get?</p>
          <label className="flex min-h-8 items-center gap-2">
            <input type="radio" name="carry" checked={!carry} onChange={() => setCarryFor(null)} />
            Only what I send from now on
          </label>
          <label className="flex min-h-8 items-center gap-2">
            <input type="radio" name="carry" checked={carry} onChange={() => setCarryFor(asked)} />
            Also the earlier part: {count(change.messages, 'message')} and{' '}
            {count(change.files, 'file')}
          </label>
        </fieldset>
      )}
      {(files.length > 0 || adding > 0) && (
        <ul aria-label="Files to send" className="flex flex-wrap gap-2">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex max-w-full items-center gap-2 rounded-lg border border-line pl-2 text-xs"
            >
              <FileText aria-hidden size={14} className="shrink-0" />
              <span className="truncate">{file.name}</span>
              <span className="shrink-0 text-muted">{size(file.bytes)}</span>
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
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
              Reading the file…
            </li>
          )}
        </ul>
      )}
      <textarea
        aria-label="Message to the agent"
        placeholder="Message the agent. Shift+Enter starts a new line."
        rows={2}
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
        className="max-h-48 min-h-16 resize-y rounded-lg border border-line bg-app-bg px-3 py-2"
      />
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={picker}
          type="file"
          hidden
          multiple
          aria-label="Files for this chat"
          accept=".pdf,.txt,.md,.csv"
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? [])
            event.target.value = ''
            void add(chosen)
          }}
        />
        <Button disabled={stopped || busy || adding > 0} onClick={() => picker.current?.click()}>
          <Paperclip aria-hidden size={16} />
          Attach file
        </Button>
        <ModelPicker />
        <Link
          to="/settings"
          state={{ section: AI_AND_CHATS }}
          className="text-sm text-muted underline hover:text-fg"
        >
          AI and chat settings
        </Link>
        <Button type="submit" variant="primary" className="ml-auto" disabled={cannotSend}>
          {meta.primaryAction}
        </Button>
      </div>
    </form>
  )
}

export function ChatView(): React.JSX.Element {
  const { chat } = useAgent()
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <ChatHeader key={chat?.id ?? 'new'} />
      <Messages />
      <ConfirmCards />
      <Composer />
    </div>
  )
}
