/* eslint-disable react-refresh/only-export-components -- the provider and its hook belong together */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  SCREENS,
  type ApiMethod,
  type components,
  type PlayerResult,
  type ScreenId
} from '@jarvis/shared'
import { ApiError, DATA_CHANGED, api } from '../api/client'
import { useGate } from '../gate/gate-host'
import { SETTINGS_CHANGED, useTimer } from '../timer/timer-context'
import { runPlayer, type PlayerReply } from './player-effects'

type Schemas = components['schemas']
export type AgentState = Schemas['AgentStateOut']
export type AgentPreferences = AgentState['preferences']
export type AgentStep = Schemas['StepOut']
export type AgentTurn = Schemas['Turn']
export type AgentCard = Schemas['PendingOut']
export type AgentWake = Schemas['Wake']
export type ChatFile = Schemas['ChatFile']
export type OpenChat = Omit<Schemas['ChatOut'], 'messages'>
type Ui = Schemas['UiState']
type Effect = Schemas['Effect']
type WakeEvent = Schemas['TickIn']['event']

export type ChatLine =
  | { id: number; from: 'owner'; text: string; files?: ChatFile[] }
  | { id: number; from: 'agent'; turn: AgentTurn }
  | ({ id: number; from: 'player' } & PlayerReply)
type NewLine =
  | { from: 'owner'; text: string; files?: ChatFile[] }
  | { from: 'agent'; turn: AgentTurn }
  | ({ from: 'player' } & PlayerReply)

const TICK_MS = 60_000
/** How long a suggestion that nobody answered stays before another may replace it. */
const KEEP_WAKE_MS = 30 * 60_000
/** Saving often comes in bursts; one check after it is enough. */
const CHECK_MS = 300

const MAX_FILE = 10 * 1024 * 1024

const LOOK_CHANGES = new Set(['look.update', 'look.undo'])

type AgentApi = {
  state: AgentState | null
  /** The saved chat on screen, or null for a new one that has no message yet. */
  chat: OpenChat | null
  /** Goes up whenever the list of chats may have changed. */
  chatsRevision: number
  lines: ChatLine[]
  wake: AgentWake | null
  busy: boolean
  error: string | null
  refresh: () => Promise<void>
  send: (message: string, carry?: boolean, origin?: 'composer') => Promise<boolean>
  run: (action: string, args: Record<string, unknown>) => Promise<boolean>
  confirm: (card: AgentCard) => Promise<boolean>
  reject: (card: AgentCard) => Promise<boolean>
  undo: (logId: string) => Promise<boolean>
  /** Owner switches that answer with the new state: preferences, consent, pause, stop. */
  control: (method: ApiMethod, path: string, body?: unknown) => Promise<boolean>
  /** The owner tapped a player result in the chat. */
  openResult: (result: PlayerResult) => void
  newChat: () => void
  openChat: (id: string) => Promise<boolean>
  showEarlier: () => Promise<boolean>
  renameChat: (title: string) => Promise<boolean>
  deleteChat: (id: string) => Promise<boolean>
  attach: (file: File) => Promise<boolean>
  detach: (file: ChatFile) => Promise<boolean>
  /** Takes the suggestion down, and tells the assistant whether it was of use. */
  dismissWake: (used?: boolean) => void
  /** Another choice for the same suggestion. */
  otherWake: () => Promise<void>
}

const nothing = async (): Promise<boolean> => false
const AgentContext = createContext<AgentApi>({
  state: null,
  chat: null,
  chatsRevision: 0,
  lines: [],
  wake: null,
  busy: false,
  error: null,
  refresh: async () => undefined,
  send: nothing,
  run: nothing,
  confirm: nothing,
  reject: nothing,
  undo: nothing,
  control: nothing,
  openResult: () => undefined,
  newChat: () => undefined,
  openChat: nothing,
  showEarlier: nothing,
  renameChat: nothing,
  deleteChat: nothing,
  attach: nothing,
  detach: nothing,
  dismissWake: () => undefined,
  otherWake: async () => undefined
})
export const useAgent = (): AgentApi => useContext(AgentContext)

function problem(e: unknown): string {
  if (e instanceof ApiError) {
    const detail = (e.body as { detail?: unknown } | null)?.detail
    if (typeof detail === 'string') return detail
  }
  return 'The agent could not be reached. Check the activity log before trying again.'
}

/** Runs after the effect, so a reply never sets state while React is still committing. */
const soon = (work: () => void): (() => void) => {
  const id = window.setTimeout(work, 0)
  return () => window.clearTimeout(id)
}

const EMPTY: Omit<OpenChat, 'id'> = { title: '', earlier: false, waiting_files: [], switch: null }

const linesOf = (messages: Schemas['ChatMessage'][]): ChatLine[] =>
  messages.map((item) =>
    item.from === 'agent' && item.turn
      ? { id: item.id, from: 'agent', turn: item.turn }
      : { id: item.id, from: 'owner', text: item.text, files: item.files }
  )

/** `readAsDataURL` works in the background, so a 10 MB file does not freeze the window. */
const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'))
    reader.readAsDataURL(file)
  })

const screenOf = (path: string): ScreenId | null =>
  SCREENS.find((id) => path === `/${id}` || path.startsWith(`/${id}/`)) ?? null

/** The card is already up; a slow or silent AI only means that it stays without a tip. */
async function addTip(
  wake: AgentWake,
  setWake: React.Dispatch<React.SetStateAction<AgentWake | null>>
): Promise<void> {
  try {
    const path = `/agent/wake/tip?reason=${encodeURIComponent(wake.reason)}`
    const { text } = await api<{ text: string | null }>('POST', path)
    if (text) setWake((now) => (now === wake ? { ...wake, ai_text: text } : now))
  } catch {
    // No tip, the suggestion stands on its own.
  }
}

export function AgentProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { requestReader, gateRevision, privacyRevision } = useGate()
  const timer = useTimer()
  const [state, setState] = useState<AgentState | null>(null)
  const [chat, setChat] = useState<OpenChat | null>(null)
  const [chatsRevision, setChatsRevision] = useState(0)
  const [lines, setLines] = useState<ChatLine[]>([])
  const [wake, setWake] = useState<AgentWake | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The owner request in progress, or 0. Stop drops it, so its late answer cannot hold up the next one. */
  const working = useRef(0)
  const lastRequest = useRef(0)
  /** Lines of this window count down; saved messages have their own positive ids. */
  const nextId = useRef(-1)
  /** The chat on screen now. A late answer belongs to the chat it was asked in. */
  const shown = useRef<string | null>(null)
  /** Goes up on every change of chat, so a slow answer cannot bring an old one back. */
  const visit = useRef(0)
  const creating = useRef<Promise<string> | null>(null)

  const kind = timer.state.status === 'idle' ? null : timer.state.kind
  // Replies can take many seconds, so effects use the window as it is when they arrive.
  const live = useRef({ timer, screen: screenOf(pathname) })
  useEffect(() => {
    live.current = { timer, screen: screenOf(pathname) }
  })
  const ui = useCallback((): Ui => {
    const { timer: now, screen } = live.current
    return {
      screen,
      timer: now.state.status,
      timer_kind: now.state.status === 'idle' ? null : now.state.kind,
      ...(now.state.status === 'expired' &&
        now.state.endedAt !== undefined && {
          timer_ended_at: new Date(now.state.endedAt).toISOString()
        })
    }
  }, [])

  const add = useCallback((line: NewLine): number => {
    const id = nextId.current--
    setLines((old) => [...old, { ...line, id }])
    return id
  }, [])

  // What the player finds is shown here and never sent back to the agent's model.
  const found = useRef<PlayerResult[]>([])
  const playerRun = useRef(0)
  const player = useCallback(
    async (effect: Effect): Promise<void> => {
      const run = ++playerRun.current
      const current = (): boolean => run === playerRun.current
      const reply = await runPlayer(effect, window.jarvis?.ext?.player, found.current, current)
      if (!current()) return
      if (reply.results) found.current = reply.results
      add({ from: 'player', ...reply })
      if (reply.lecture) navigate('/browser', { state: { player: 'youtube' } })
    },
    [add, navigate]
  )

  const apply = useCallback(
    (effects: Effect[]) => {
      for (const effect of effects) {
        const { timer: now } = live.current
        if (effect.type === 'navigate' && effect.screen) navigate(`/${effect.screen}`)
        else if (effect.type === 'open_book' && effect.document_id)
          requestReader({ documentId: effect.document_id, page: effect.page ?? 1 })
        else if (effect.type === 'open_question' && effect.question_id)
          navigate(`/pyq/question/${encodeURIComponent(effect.question_id)}`)
        else if (effect.type === 'player') void player(effect)
        else if (effect.type === 'timer') {
          if (effect.op === 'start_focus') now.startFocus(effect.minutes ?? undefined)
          else if (effect.op === 'start_break') now.startBreak(effect.minutes ?? undefined)
          else if (effect.op === 'pause') now.pause()
          else if (effect.op === 'resume') now.resume()
          else if (effect.op === 'stop') now.stop()
        }
      }
    },
    [navigate, player, requestReader]
  )

  const refresh = useCallback(async () => {
    try {
      setState(await api<AgentState>('GET', '/agent/state'))
    } catch (e) {
      setError(problem(e))
    }
  }, [])

  const newChat = useCallback(() => {
    visit.current++
    shown.current = null
    creating.current = null
    setChat(null)
    setLines([])
  }, [])

  /** The chat on screen; a new one is made with its first message or file. */
  const ensureChat = useCallback((): Promise<string> => {
    if (shown.current) return Promise.resolve(shown.current)
    if (!creating.current) {
      const now = visit.current
      const made = api<{ id: string }>('POST', '/agent/chats').then(({ id }) => {
        if (now === visit.current) {
          shown.current = id
          setChat({ id, ...EMPTY })
        }
        return id
      })
      creating.current = made
      made
        .catch(() => undefined)
        .finally(() => {
          if (creating.current === made) creating.current = null
        })
    }
    return creating.current
  }, [])

  const readChat = useCallback(async (id: string, before?: number): Promise<Schemas['ChatOut']> => {
    const from = before === undefined ? '' : `?before=${before}`
    return api('GET', `/agent/chats/${id}${from}`)
  }, [])

  /** One owner request at a time, so a double tap cannot act twice. */
  const once = useCallback(async (work: () => Promise<void>): Promise<boolean> => {
    if (working.current) return false
    const id = ++lastRequest.current
    working.current = id
    setBusy(true)
    setError(null)
    try {
      await work()
      return true
    } catch (e) {
      // After Stop the refusal is what the owner asked for, not a problem to show.
      if (working.current !== id) return true
      setError(problem(e))
      return false
    } finally {
      if (working.current === id) {
        working.current = 0
        setBusy(false)
      }
    }
  }, [])

  const settled = useCallback((steps: AgentStep[]) => {
    if (steps.some((s) => s.action === 'settings.update' && s.status !== 'waiting'))
      window.dispatchEvent(new Event(SETTINGS_CHANGED))
    if (steps.some((s) => LOOK_CHANGES.has(s.action) && ['done', 'undone'].includes(s.status)))
      window.dispatchEvent(new Event('jarvis:mods-changed'))
  }, [])

  const turn = useCallback(
    async (path: string, body: object): Promise<boolean> => {
      const ok = await once(async () => {
        const chat_id = shown.current
        const reply = await api<AgentTurn>('POST', path, {
          ...body,
          ...(chat_id ? { chat_id } : {}),
          ui: ui()
        })
        if (shown.current === chat_id) add({ from: 'agent', turn: reply })
        setChatsRevision((n) => n + 1)
        settled(reply.steps ?? [])
        apply(reply.effects ?? [])
      })
      await refresh()
      return ok
    },
    [add, apply, once, refresh, settled, ui]
  )

  const control = useCallback(
    async (method: ApiMethod, path: string, body?: unknown): Promise<boolean> => {
      // Stopping must work while a reply is still on its way.
      const stop = path === '/agent/running'
      const work = async (): Promise<void> => setState(await api<AgentState>(method, path, body))
      if (!stop) {
        const ok = await once(work)
        if (!ok) await refresh()
        return ok
      }
      setError(null)
      playerRun.current++ // a song still being looked up must not start after Stop
      try {
        await work()
        working.current = 0
        setBusy(false)
        setWake(null)
        return true
      } catch (e) {
        setError(problem(e))
        return false
      }
    },
    [once, refresh]
  )

  const waiting = useRef<ChatFile[]>([])
  const linesRef = useRef<ChatLine[]>([])
  useEffect(() => {
    waiting.current = chat?.waiting_files ?? []
    linesRef.current = lines
  })

  /** Which name the chat has now, and what the AI chosen now has not seen of it. */
  const lookAgain = useCallback(async (): Promise<void> => {
    const id = shown.current
    if (!id) return
    try {
      const found = await readChat(id)
      if (shown.current === id)
        setChat((now) => now && { ...now, title: found.title, switch: found.switch })
    } catch {
      // The chat on screen stays as it is.
    }
  }, [readChat])

  const send = useCallback(
    async (message: string, carry?: boolean, origin?: 'composer'): Promise<boolean> => {
      if (working.current) return false
      let id: string
      try {
        id = await ensureChat()
      } catch (e) {
        setError(problem(e))
        return false
      }
      if (working.current || shown.current !== id) return false
      const files = waiting.current
      // A shortcut may have been clicked just before an attachment finished loading.
      if (files.length && origin !== 'composer') return false
      const line = add({ from: 'owner', text: message, files })
      setChat((now) => now && { ...now, waiting_files: [] })
      const ok = await turn('/agent/chat', {
        message,
        ...(files.length ? { file_ids: files.map((file) => file.id) } : {}),
        ...(carry === undefined ? {} : { carry })
      })
      if (shown.current !== id) return ok
      if (!ok) {
        // The words go back to the message box, so they must not also look sent.
        setLines((old) => old.filter((item) => item.id !== line))
        setChat((now) => now && { ...now, waiting_files: files })
      }
      await lookAgain()
      return ok
    },
    [add, ensureChat, lookAgain, turn]
  )

  const openChat = useCallback(
    async (id: string): Promise<boolean> => {
      const now = ++visit.current
      setError(null)
      try {
        const { messages, ...found } = await readChat(id)
        if (now !== visit.current) return false
        shown.current = id
        creating.current = null
        setChat(found)
        setLines(linesOf(messages))
        return true
      } catch (e) {
        if (now === visit.current) setError(problem(e))
        return false
      }
    },
    [readChat]
  )

  const showEarlier = useCallback(async (): Promise<boolean> => {
    const id = shown.current
    const first = linesRef.current.find((line) => line.id > 0)
    if (!id || !first) return false
    try {
      const { messages, earlier } = await readChat(id, first.id)
      if (shown.current !== id) return false
      setLines((old) => (old[0]?.id === first.id ? [...linesOf(messages), ...old] : old))
      setChat((now) => now && { ...now, earlier })
      return true
    } catch (e) {
      setError(problem(e))
      return false
    }
  }, [readChat])

  const renameChat = useCallback(async (title: string): Promise<boolean> => {
    const id = shown.current
    if (!id) return false
    try {
      const { chats } = await api<Schemas['ChatList']>('PUT', `/agent/chats/${id}`, { title })
      const saved = chats.find((item) => item.id === id)?.title ?? title
      if (shown.current === id) setChat((now) => now && { ...now, title: saved })
      setChatsRevision((n) => n + 1)
      return true
    } catch (e) {
      setError(problem(e))
      return false
    }
  }, [])

  const deleteChat = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await api('DELETE', `/agent/chats/${id}`)
        if (shown.current === id) newChat()
        setChatsRevision((n) => n + 1)
        return true
      } catch (e) {
        setError(problem(e))
        return false
      }
    },
    [newChat]
  )

  const attach = useCallback(
    async (file: File): Promise<boolean> => {
      setError(null)
      if (file.size > MAX_FILE) {
        setError(`${file.name} is larger than 10 MB, so it was not added.`)
        return false
      }
      try {
        const [id, base64] = await Promise.all([ensureChat(), base64Of(file)])
        const saved = await api<ChatFile>('POST', `/agent/chats/${id}/files`, {
          name: file.name,
          base64
        })
        if (shown.current === id)
          setChat((now) => now && { ...now, waiting_files: [...now.waiting_files, saved] })
        return true
      } catch (e) {
        setError(problem(e))
        return false
      }
    },
    [ensureChat]
  )

  const detach = useCallback(async (file: ChatFile): Promise<boolean> => {
    try {
      await api('DELETE', `/agent/files/${file.id}`)
      setChat(
        (now) =>
          now && { ...now, waiting_files: now.waiting_files.filter((item) => item.id !== file.id) }
      )
      return true
    } catch (e) {
      setError(problem(e))
      return false
    }
  }, [])

  // Another AI, or a new consent, changes what it could get of this chat.
  const route = `${state?.ai_ready} ${state?.destination}`
  useEffect(() => soon(() => void lookAgain()), [route, lookAgain])

  // Deleting saved chats under Privacy or Settings empties the screen too.
  const seenPrivacy = useRef(privacyRevision)
  useEffect(() => {
    if (seenPrivacy.current === privacyRevision) return
    seenPrivacy.current = privacyRevision
    return soon(() => {
      setChatsRevision((n) => n + 1)
      const id = shown.current
      if (!id) return
      readChat(id).catch((e) => {
        if (e instanceof ApiError && e.status === 404 && shown.current === id) newChat()
      })
    })
  }, [newChat, privacyRevision, readChat])

  /** The suggestion on screen and since when, known before React has drawn it. */
  const up = useRef<{ wake: AgentWake; since: number } | null>(null)
  useEffect(() => {
    if (up.current && up.current.wake.reason !== wake?.reason) up.current = null
  }, [wake])
  const lastTick = useRef<Promise<void>>(Promise.resolve())

  const askForWake = useCallback(
    async (event: WakeEvent): Promise<void> => {
      const shown = up.current
      // An unanswered suggestion is not pushed away by the next one, except by the break after a block.
      const breakNow = event === 'focus_finished' && !shown?.wake.reason.startsWith('break:')
      if (shown && !breakNow && Date.now() - shown.since < KEEP_WAKE_MS) return
      try {
        const found = await api<AgentWake | null>('POST', '/agent/tick', { event, ui: ui() })
        if (!found) return
        up.current = { wake: found, since: Date.now() }
        setWake(found)
        if (found.tip) void addTip(found, setWake)
        settled(found.steps ?? [])
        await refresh()
      } catch {
        // A missed wake is only a missed suggestion.
      }
    },
    [refresh, settled, ui]
  )
  /** One check at a time: two answers together would show only the later one. */
  const tick = useCallback(
    (event: WakeEvent): Promise<void> =>
      (lastTick.current = lastTick.current.then(() => askForWake(event))),
    [askForWake]
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the reply arrives
    void refresh()
  }, [refresh])

  // A card that ran out must not stay on screen until something else reloads the state.
  const pending = state?.pending
  useEffect(() => {
    if (!pending?.length) return
    const first = Math.min(...pending.map((card) => Date.parse(card.expires_at)))
    // At least a second apart, in case the two clocks differ.
    const id = window.setTimeout(() => void refresh(), Math.max(1000, first - Date.now() + 500))
    return () => window.clearTimeout(id)
  }, [pending, refresh])

  const awake = Boolean(state?.running && state.preferences.proactive)
  useEffect(() => {
    if (!awake) return
    const cancel = soon(() => void tick('app_opened'))
    const id = window.setInterval(() => void tick('schedule'), TICK_MS)
    return () => {
      cancel()
      window.clearInterval(id)
    }
  }, [awake, tick])

  const focusOver = timer.state.status === 'expired' && kind === 'focus'
  useEffect(() => {
    if (!awake || !focusOver) return
    return soon(() => void tick('focus_finished'))
  }, [awake, focusOver, tick])

  // A suggestion goes away once what it asks for is done, wherever in the app that happened.
  const breakTaken = Boolean(wake?.reason.startsWith('break:')) && timer.state.status !== 'expired'
  useEffect(() => {
    if (!wake) return
    let alive = true
    let waiting: number | undefined
    const drop = (): void => setWake((now) => (now === wake ? null : now))
    if (breakTaken) return soon(drop)
    const check = (): void => {
      window.clearTimeout(waiting)
      waiting = window.setTimeout(() => {
        void api<{ open: boolean }>('GET', `/agent/wake?reason=${encodeURIComponent(wake.reason)}`)
          .then((found) => alive && !found.open && drop())
          .catch(() => undefined) // unknown is not a reason to hide it
      }, CHECK_MS)
    }
    check()
    window.addEventListener(DATA_CHANGED, check)
    return () => {
      alive = false
      window.clearTimeout(waiting)
      window.removeEventListener(DATA_CHANGED, check)
    }
  }, [wake, breakTaken, gateRevision, pathname])

  const seenGate = useRef(gateRevision)
  useEffect(() => {
    if (seenGate.current === gateRevision) return
    seenGate.current = gateRevision
    if (!awake) return
    return soon(() => void tick('gate_finished'))
  }, [awake, gateRevision, tick])

  const value = useMemo<AgentApi>(
    () => ({
      state,
      chat,
      chatsRevision,
      lines,
      wake,
      busy,
      error,
      refresh,
      send,
      run: (action, args) => turn('/agent/run', { action, args }),
      confirm: (card) =>
        turn(`/agent/pending/${card.id}/confirm`, { digest: card.digest, confirmed: true }),
      reject: (card) =>
        control('POST', `/agent/pending/${card.id}/reject`, { digest: card.digest }),
      undo: (logId) => turn(`/agent/log/${logId}/undo`, {}),
      control,
      newChat,
      openChat,
      showEarlier,
      renameChat,
      deleteChat,
      attach,
      detach,
      dismissWake: (used = false) => {
        setWake(null)
        if (!wake) return
        void api<AgentState>('POST', '/agent/wake/answer', { reason: wake.reason, used })
          .then(setState)
          .catch(() => undefined) // not counting one answer is harmless
      },
      openResult: ({ source, videoId }) =>
        void player({ type: 'player', op: 'open', source, video_id: videoId }),
      otherWake: async () => {
        if (!wake) return
        try {
          const body = { reason: wake.reason, ui: ui() }
          const found = await api<AgentWake | null>('POST', '/agent/wake/other', body)
          if (found) setWake((now) => (now === wake ? found : now))
        } catch {
          // The first choice stays.
        }
      }
    }),
    [
      state,
      chat,
      chatsRevision,
      lines,
      wake,
      busy,
      error,
      refresh,
      send,
      turn,
      control,
      newChat,
      openChat,
      showEarlier,
      renameChat,
      deleteChat,
      attach,
      detach,
      ui,
      player
    ]
  )
  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}
