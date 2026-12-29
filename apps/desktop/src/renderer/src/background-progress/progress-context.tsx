import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { components } from '@jarvis/shared'
import type { BackgroundProgressApi } from '@jarvis/shared/src/ipc-ext/background-progress'
import { api, listDocuments } from '../api/client'
import { getMaterial } from '../api/telegram'
import {
  formatTerminalAnnouncement,
  type BackgroundTask,
  type BackgroundTaskKind
} from './progress-model'
import { useLocale } from '../i18n/locale-context'

export const BACKGROUND_PROGRESS_EVENT = 'jarvis:background-progress'
export const BACKGROUND_PROGRESS_REFRESH_EVENT = 'jarvis:background-progress-refresh'

type UpgradesView = components['schemas']['UpgradesView']
type Job = components['schemas']['JobView']
type BookOcr = components['schemas']['BookOcr']

type ContextValue = {
  tasks: BackgroundTask[]
  historyMs: Partial<Record<BackgroundTaskKind, number>>
  hasActiveTasks: boolean
  announcement: string
  upsertTask: (task: BackgroundTask) => void
  markDone: (id: string) => void
  markFailed: (id: string, error?: string) => void
  markCanceled: (id: string) => void
  dismissTask: (id: string) => void
  registerCancel: (id: string, handler: () => void) => () => void
  cancelTask: (id: string) => void
  canCancel: (id: string) => boolean
}

const BackgroundProgressContext = createContext<ContextValue | null>(null)

function getBridge(): BackgroundProgressApi | undefined {
  return (window as { jarvis?: { ext?: { 'background-progress'?: BackgroundProgressApi } } }).jarvis
    ?.ext?.['background-progress']
}

// eslint-disable-next-line react-refresh/only-export-components -- paired event helper
export function dispatchBackgroundTask(task: BackgroundTask): void {
  window.dispatchEvent(new CustomEvent<BackgroundTask>(BACKGROUND_PROGRESS_EVENT, { detail: task }))
}

/** Asks the single central poller to check sidecar job status immediately. */
// eslint-disable-next-line react-refresh/only-export-components -- paired event helper
export function requestBackgroundRefresh(): void {
  window.dispatchEvent(new Event(BACKGROUND_PROGRESS_REFRESH_EVENT))
}

const ACTIVE_UPGRADE_STATES = new Set<Job['state']>(['running', 'checking'])
const ACTIVE_POLL_MS = 4000
const IDLE_POLL_MS = 15_000

function jobToTask(job: Job, startedAt: number): BackgroundTask {
  const state: BackgroundTask['state'] = ACTIVE_UPGRADE_STATES.has(job.state)
    ? 'running'
    : job.state === 'failed' || job.state === 'checks_failed'
      ? 'failed'
      : job.state === 'cancelled'
        ? 'canceled'
        : 'completed'
  return {
    id: `upgrade:${job.id}`,
    kind: 'mod-build',
    title: job.requirement,
    state,
    startedAt,
    updatedAt: Date.now(),
    current: job.steps,
    // OpenCode's step cap (e.g. 80) is NOT a total; never display it as 100%.
    total: null,
    limit: job.max_steps,
    unit: 'steps',
    phase: job.message || undefined,
    closeBehavior: 'stops',
    cancelable: job.state === 'running'
  }
}

export function BackgroundProgressProvider({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const { locale } = useLocale()
  // Keep the poller and transitions independent of presentation preferences.
  // Translate a terminal announcement once, when it happens, not on locale changes.
  const announcementLocale = useRef(locale)
  useLayoutEffect(() => {
    announcementLocale.current = locale
  }, [locale])
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const [historyMs, setHistoryMs] = useState<Partial<Record<BackgroundTaskKind, number>>>({})
  const [announcement, setAnnouncement] = useState('')
  const cancelHandlers = useRef<Map<string, () => void>>(new Map())
  const dismissedRef = useRef<Set<string>>(new Set())
  const startedAtRef = useRef<Map<string, number>>(new Map())
  const doneAtStartRef = useRef<Map<string, number>>(new Map())
  const tasksRef = useRef<BackgroundTask[]>([])
  const ocrKnownIdleRef = useRef<Set<number>>(new Set())
  const ocrFullScanRef = useRef<boolean>(true)

  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])

  // Load persisted ETA history and register Electron's native close confirmation dialog once.
  useEffect(() => {
    const bridge = getBridge()
    if (!bridge) return
    let alive = true
    void bridge
      .loadHistory()
      .then((loaded) => {
        if (alive && loaded) setHistoryMs(loaded as Partial<Record<BackgroundTaskKind, number>>)
      })
      .catch(() => undefined)
    void bridge.watchClose().catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const recordDuration = useCallback((task: BackgroundTask, endedAt: number): void => {
    const duration = Math.max(0, endedAt - task.startedAt)
    // A run the app joined part way through is not a whole run.
    if (duration <= 0 || (task.doneAtStart ?? 0) > 0) return
    setHistoryMs((prev) => {
      const existing = prev[task.kind]
      const next = existing ? Math.round((existing + duration) / 2) : duration
      return { ...prev, [task.kind]: next }
    })
    const bridge = getBridge()
    if (bridge) void bridge.saveDuration(task.kind, duration).catch(() => undefined)
  }, [])

  const applyTask = useCallback(
    (incoming: BackgroundTask): void => {
      // Never resurrect a task the user already dismissed unless it genuinely restarts.
      if (incoming.state !== 'running' && dismissedRef.current.has(incoming.id)) return
      if (incoming.state === 'running') dismissedRef.current.delete(incoming.id)
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === incoming.id)
        const previous = idx === -1 ? undefined : prev[idx]
        if (previous?.state === 'running' && incoming.state !== 'running') {
          if (incoming.state === 'completed') recordDuration(previous, incoming.updatedAt)
          setAnnouncement(
            formatTerminalAnnouncement(incoming.title, incoming.state, announcementLocale.current)
          )
        }
        if (idx === -1) return [...prev, incoming]
        const copy = prev.slice()
        copy[idx] = incoming
        return copy
      })
    },
    [recordDuration]
  )

  const upsertTask = applyTask

  const transition = useCallback(
    (id: string, state: 'completed' | 'failed' | 'canceled', error?: string): void => {
      const now = Date.now()
      setTasks((prev) => {
        const target = prev.find((t) => t.id === id)
        if (!target) return prev
        if (target.state === 'running' && state === 'completed') recordDuration(target, now)
        if (target.state === 'running')
          setAnnouncement(
            formatTerminalAnnouncement(target.title, state, announcementLocale.current)
          )
        return prev.map((t) =>
          t.id === id ? { ...t, state, updatedAt: now, ...(error ? { error } : {}) } : t
        )
      })
    },
    [recordDuration]
  )

  const markDone = useCallback((id: string): void => transition(id, 'completed'), [transition])
  const markFailed = useCallback(
    (id: string, error?: string): void => transition(id, 'failed', error),
    [transition]
  )
  const markCanceled = useCallback((id: string): void => transition(id, 'canceled'), [transition])

  const dismissTask = useCallback((id: string): void => {
    dismissedRef.current.add(id)
    cancelHandlers.current.delete(id)
    setTasks((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const registerCancel = useCallback((id: string, handler: () => void): (() => void) => {
    cancelHandlers.current.set(id, handler)
    return () => {
      if (cancelHandlers.current.get(id) === handler) {
        cancelHandlers.current.delete(id)
      }
    }
  }, [])

  const canCancel = useCallback((id: string): boolean => cancelHandlers.current.has(id), [])

  const cancelTask = useCallback((id: string): void => {
    const handler = cancelHandlers.current.get(id)
    if (handler) handler()
  }, [])

  // Single central poller: always runs (4s active, 15s idle, immediate on refresh event).
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let polling = false
    let refreshPending = false

    const schedule = (delayMs: number): void => {
      if (!alive) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void poll(), delayMs)
    }

    // Times count from when the app first saw the task running. A request's or a message's
    // own date includes the waiting before any work began.
    const rememberStart = (id: string): number => {
      const existing = startedAtRef.current.get(id)
      if (existing !== undefined) return existing
      const start = Date.now()
      startedAtRef.current.set(id, start)
      return start
    }

    const rememberDone = (id: string, done: number): number => {
      const existing = doneAtStartRef.current.get(id)
      if (existing !== undefined) return existing
      doneAtStartRef.current.set(id, done)
      return done
    }

    const forgetStart = (id: string): void => {
      startedAtRef.current.delete(id)
      doneAtStartRef.current.delete(id)
    }

    const syncUpgrades = async (): Promise<boolean> => {
      try {
        const view = await api<UpgradesView>('GET', '/upgrades')
        if (!alive || !view || !Array.isArray(view.jobs)) return false
        let active = false
        for (const job of view.jobs) {
          const id = `upgrade:${job.id}`
          if (ACTIVE_UPGRADE_STATES.has(job.state)) {
            active = true
            cancelHandlers.current.set(id, () => {
              void api('POST', `/upgrades/${job.id}/cancel`, { confirmed: true })
                .then(() => markCanceled(id))
                .catch(() => undefined)
            })
            applyTask(jobToTask(job, rememberStart(id)))
          } else {
            const existing = tasksRef.current.find((t) => t.id === id)
            if (existing?.state === 'running') {
              applyTask(jobToTask(job, existing.startedAt))
            }
            forgetStart(id)
          }
        }
        return active
      } catch {
        return false
      }
    }

    const syncOcr = async (): Promise<boolean> => {
      try {
        const fullScan = ocrFullScanRef.current
        ocrFullScanRef.current = false
        const runningIds = new Set(
          tasksRef.current.filter((t) => t.kind === 'ocr' && t.state === 'running').map((t) => t.id)
        )
        // Skip listing documents entirely when no OCR job is running and a full scan already ran.
        if (!fullScan && runningIds.size === 0) return false
        const docs = await listDocuments()
        if (!alive || !Array.isArray(docs)) return false
        let active = false
        for (const doc of docs) {
          if (!doc.scanned) continue
          const id = `ocr:${doc.id}`
          if (!fullScan && !runningIds.has(id) && ocrKnownIdleRef.current.has(doc.id)) continue
          try {
            const status = await api<BookOcr>('GET', `/library/documents/${doc.id}/ocr`)
            if (!alive || !status) continue
            if (status.status === 'running') {
              ocrKnownIdleRef.current.delete(doc.id)
              active = true
              cancelHandlers.current.set(id, () => {
                void api('POST', `/library/documents/${doc.id}/ocr`, {
                  action: 'cancel',
                  confirmed: true
                })
                  .then(() => markCanceled(id))
                  .catch(() => undefined)
              })
              applyTask({
                id,
                kind: 'ocr',
                title: `OCR: ${doc.title}`,
                state: 'running',
                startedAt: rememberStart(id),
                updatedAt: Date.now(),
                current: status.pages_done,
                doneAtStart: rememberDone(id, status.pages_done),
                total: status.page_count > 0 ? status.page_count : null,
                unit: 'pages',
                closeBehavior: 'resumes',
                cancelable: true
              })
            } else {
              if (status.status === 'done' || status.status === 'none') {
                ocrKnownIdleRef.current.add(doc.id)
              }
              const existing = tasksRef.current.find((t) => t.id === id)
              if (status.status === 'paused') {
                // Paused is not canceled: drop the strip entry silently. Resuming
                // asks for a refresh, which scans again and brings it back.
                cancelHandlers.current.delete(id)
                setTasks((prev) => prev.filter((t) => t.id !== id))
              } else if (existing?.state === 'running') {
                applyTask({
                  id,
                  kind: 'ocr',
                  title: `OCR: ${doc.title}`,
                  state: status.status === 'done' ? 'completed' : 'canceled',
                  startedAt: existing.startedAt,
                  updatedAt: Date.now(),
                  current: status.pages_done,
                  total: status.page_count > 0 ? status.page_count : null,
                  unit: 'pages',
                  closeBehavior: 'resumes'
                })
              }
              forgetStart(id)
            }
          } catch {
            // Skip one book if its OCR status endpoint is temporarily unavailable.
          }
        }
        return active
      } catch {
        return false
      }
    }

    const syncTelegram = async (): Promise<boolean> => {
      try {
        const [queued, failed, saved] = await Promise.all([
          getMaterial('queued'),
          getMaterial('failed'),
          getMaterial('saved')
        ])
        if (!alive) return false
        const queuedIds = new Set(queued.map((i) => `telegram:${i.id}`))
        const failedIds = new Set(failed.map((i) => `telegram:${i.id}`))
        const savedIds = new Set(saved.map((i) => `telegram:${i.id}`))

        for (const item of queued) {
          const id = `telegram:${item.id}`
          applyTask({
            id,
            kind: 'telegram-download',
            title: `Telegram: ${item.title}`,
            state: 'running',
            startedAt: rememberStart(id),
            updatedAt: Date.now(),
            current: 0,
            total: null,
            unit: 'files',
            phase: 'Waiting to download',
            closeBehavior: 'resumes'
          })
        }
        for (const item of failed) {
          const id = `telegram:${item.id}`
          forgetStart(id)
          if (dismissedRef.current.has(id)) continue
          applyTask({
            id,
            kind: 'telegram-download',
            title: `Telegram: ${item.title}`,
            state: 'failed',
            startedAt: Date.now(),
            updatedAt: Date.now(),
            current: 0,
            total: null,
            unit: 'files',
            closeBehavior: 'resumes',
            error: item.message || undefined
          })
        }
        // Complete any previously queued Telegram item that finished downloading or left the queue.
        for (const t of tasksRef.current) {
          if (t.kind !== 'telegram-download' || t.state !== 'running') continue
          if (savedIds.has(t.id) || (!queuedIds.has(t.id) && !failedIds.has(t.id))) {
            markDone(t.id)
            forgetStart(t.id)
          }
        }
        return queued.length > 0
      } catch {
        return false
      }
    }

    const poll = async (): Promise<void> => {
      if (!alive || document.hidden) {
        schedule(IDLE_POLL_MS)
        return
      }
      if (polling) {
        refreshPending = true
        return
      }
      polling = true
      refreshPending = false
      try {
        const [uActive, oActive, tActive] = await Promise.all([
          syncUpgrades(),
          syncOcr(),
          syncTelegram()
        ])
        const anyLocalActive = tasksRef.current.some((t) => t.state === 'running')
        if (refreshPending) {
          schedule(0)
        } else {
          schedule(uActive || oActive || tActive || anyLocalActive ? ACTIVE_POLL_MS : IDLE_POLL_MS)
        }
      } finally {
        polling = false
      }
    }

    const onRefresh = (): void => {
      ocrFullScanRef.current = true
      if (polling) {
        refreshPending = true
        return
      }
      schedule(0)
    }
    const onVisibility = (): void => {
      if (!document.hidden) onRefresh()
    }

    window.addEventListener(BACKGROUND_PROGRESS_REFRESH_EVENT, onRefresh)
    document.addEventListener('visibilitychange', onVisibility)
    void poll()

    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      window.removeEventListener(BACKGROUND_PROGRESS_REFRESH_EVENT, onRefresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [applyTask, markCanceled, markDone])

  useEffect(() => {
    const onEvent = (event: Event): void => {
      const detail = (event as CustomEvent<BackgroundTask>).detail
      if (detail && typeof detail.id === 'string') applyTask(detail)
    }
    window.addEventListener(BACKGROUND_PROGRESS_EVENT, onEvent)
    return () => window.removeEventListener(BACKGROUND_PROGRESS_EVENT, onEvent)
  }, [applyTask])

  const hasActiveTasks = useMemo(() => tasks.some((t) => t.state === 'running'), [tasks])

  // Trigger Electron's will-prevent-unload dialog while a background task is active.
  useEffect(() => {
    if (!hasActiveTasks) return
    const onBeforeUnload = (event: BeforeUnloadEvent): string => {
      event.preventDefault()
      event.returnValue = ''
      return ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasActiveTasks])

  const value = useMemo<ContextValue>(
    () => ({
      tasks,
      historyMs,
      hasActiveTasks,
      announcement,
      upsertTask,
      markDone,
      markFailed,
      markCanceled,
      dismissTask,
      registerCancel,
      cancelTask,
      canCancel
    }),
    [
      tasks,
      historyMs,
      hasActiveTasks,
      announcement,
      upsertTask,
      markDone,
      markFailed,
      markCanceled,
      dismissTask,
      registerCancel,
      cancelTask,
      canCancel
    ]
  )

  return (
    <BackgroundProgressContext.Provider value={value}>
      {children}
    </BackgroundProgressContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components -- paired provider and hook
export function useOptionalBackgroundProgress(): ContextValue | null {
  return useContext(BackgroundProgressContext)
}

// eslint-disable-next-line react-refresh/only-export-components -- paired provider and hook
export function useBackgroundProgress(): ContextValue {
  const ctx = useContext(BackgroundProgressContext)
  if (!ctx) {
    throw new Error('useBackgroundProgress must be used inside BackgroundProgressProvider')
  }
  return ctx
}
