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
type Ui = Schemas['UiState']
type Effect = Schemas['Effect']
type WakeEvent = Schemas['TickIn']['event']

export type ChatLine =
  | { id: number; from: 'owner'; text: string }
  | { id: number; from: 'agent'; turn: AgentTurn }
  | ({ id: number; from: 'player' } & PlayerReply)

const TICK_MS = 60_000
/** Saving often comes in bursts; one check after it is enough. */
const CHECK_MS = 300
/** Older lines leave the window; nothing of the chat is saved anywhere. */
const MAX_LINES = 60

const LOOK_CHANGES = new Set(['look.update', 'look.undo'])

type AgentApi = {
  state: AgentState | null
  lines: ChatLine[]
  wake: AgentWake | null
  busy: boolean
  error: string | null
  refresh: () => Promise<void>
  send: (message: string) => Promise<boolean>
  run: (action: string, args: Record<string, unknown>) => Promise<boolean>
  confirm: (card: AgentCard) => Promise<boolean>
  reject: (card: AgentCard) => Promise<boolean>
  undo: (logId: string) => Promise<boolean>
  /** Owner switches that answer with the new state: preferences, consent, pause, stop, clear chat. */
  control: (method: ApiMethod, path: string, body?: unknown) => Promise<boolean>
  clearChat: () => Promise<boolean>
  dismissWake: () => void
  /** The owner tapped a player result in the chat. */
  openResult: (result: PlayerResult) => void
}

const nothing = async (): Promise<boolean> => false
const AgentContext = createContext<AgentApi>({
  state: null,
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
  clearChat: nothing,
  dismissWake: () => undefined,
  openResult: () => undefined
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

const screenOf = (path: string): ScreenId | null =>
  SCREENS.find((id) => path === `/${id}` || path.startsWith(`/${id}/`)) ?? null

export function AgentProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { requestReader, gateRevision } = useGate()
  const timer = useTimer()
  const [state, setState] = useState<AgentState | null>(null)
  const [lines, setLines] = useState<ChatLine[]>([])
  const [wake, setWake] = useState<AgentWake | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The owner request in progress, or 0. Stop drops it, so its late answer cannot hold up the next one. */
  const working = useRef(0)
  const lastRequest = useRef(0)
  const nextId = useRef(1)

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
      timer_kind: now.state.status === 'idle' ? null : now.state.kind
    }
  }, [])

  const add = useCallback(
    (
      line:
        | { from: 'owner'; text: string }
        | { from: 'agent'; turn: AgentTurn }
        | ({ from: 'player' } & PlayerReply)
    ): number => {
      const id = nextId.current++
      setLines((old) => [...old, { ...line, id }].slice(-MAX_LINES))
      return id
    },
    []
  )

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
        const reply = await api<AgentTurn>('POST', path, { ...body, ui: ui() })
        add({ from: 'agent', turn: reply })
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

  const send = useCallback(
    async (message: string): Promise<boolean> => {
      if (working.current) return false
      const line = add({ from: 'owner', text: message })
      const ok = await turn('/agent/chat', { message })
      // The words go back to the message box, so they must not also look sent.
      if (!ok) setLines((old) => old.filter((item) => item.id !== line))
      return ok
    },
    [add, turn]
  )

  const tick = useCallback(
    async (event: WakeEvent): Promise<void> => {
      if (working.current) return
      try {
        const found = await api<AgentWake | null>('POST', '/agent/tick', { event, ui: ui() })
        if (!found) return
        setWake(found)
        settled(found.steps ?? [])
        await refresh()
      } catch {
        // A missed wake is only a missed suggestion.
      }
    },
    [refresh, settled, ui]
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
      clearChat: async () => {
        const ok = await control('POST', '/agent/chat/reset')
        if (ok) setLines([])
        return ok
      },
      dismissWake: () => setWake(null),
      openResult: ({ source, videoId }) =>
        void player({ type: 'player', op: 'open', source, video_id: videoId })
    }),
    [state, lines, wake, busy, error, refresh, send, turn, control, player]
  )
  return <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
}
