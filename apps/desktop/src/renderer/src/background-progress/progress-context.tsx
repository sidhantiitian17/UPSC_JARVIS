import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { components } from '@jarvis/shared'
import type { BackgroundProgressApi } from '@jarvis/shared/src/ipc-ext/background-progress'
import { api } from '../api/client'
import type { BackgroundTask, BackgroundTaskKind } from './progress-model'

export const BACKGROUND_PROGRESS_EVENT = 'jarvis:background-progress'

type UpgradesView = components['schemas']['UpgradesView']
type Job = components['schemas']['JobView']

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

const ACTIVE_UPGRADE_STATES = new Set<Job['state']>(['running', 'checking'])
const UPGRADE_POLL_MS = 4000

function jobToTask(job: Job, existingStartedAt?: number): BackgroundTask {
  const parsed = Date.parse(job.created_at)
  const startedAt = existingStartedAt ?? (Number.isFinite(parsed) ? parsed : Date.now())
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
  const [tasks, setTasks] = useState<BackgroundTask[]>([])
  const [historyMs, setHistoryMs] = useState<Partial<Record<BackgroundTaskKind, number>>>({})
  const [announcement, setAnnouncement] = useState('')
  const cancelHandlers = useRef<Map<string, () => void>>(new Map())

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
    if (duration <= 0) return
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
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === incoming.id)
        const previous = idx === -1 ? undefined : prev[idx]
        if (previous?.state === 'running' && incoming.state !== 'running') {
          if (incoming.state === 'completed') recordDuration(previous, incoming.updatedAt)
          setAnnouncement(`${incoming.title}: ${incoming.state}`)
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
        if (target.state === 'running') setAnnouncement(`${target.title}: ${state}`)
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

  // Restore any active upgrade jobs from the sidecar on launch or reload.
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null

    const syncUpgrades = async (): Promise<void> => {
      try {
        const view = await api<UpgradesView>('GET', '/upgrades')
        if (!alive || !view || !Array.isArray(view.jobs)) return
        let anyActive = false
        for (const job of view.jobs) {
          const id = `upgrade:${job.id}`
          if (ACTIVE_UPGRADE_STATES.has(job.state)) {
            anyActive = true
            cancelHandlers.current.set(id, () => {
              void api('POST', `/upgrades/${job.id}/cancel`, { confirmed: true })
                .then(() => markCanceled(id))
                .catch(() => undefined)
            })
            applyTask(jobToTask(job))
          } else {
            // Update only if already tracked in the strip.
            setTasks((prev) => {
              const existing = prev.find((t) => t.id === id)
              if (!existing || existing.state !== 'running') return prev
              const next = jobToTask(job, existing.startedAt)
              if (next.state === 'completed') recordDuration(existing, next.updatedAt)
              setAnnouncement(`${next.title}: ${next.state}`)
              return prev.map((t) => (t.id === id ? next : t))
            })
          }
        }
        if (alive && anyActive) {
          timer = setTimeout(() => void syncUpgrades(), UPGRADE_POLL_MS)
        }
      } catch {
        // Sidecar may not be ready yet; silent retry is handled by producer screens.
      }
    }

    void syncUpgrades()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [applyTask, markCanceled, recordDuration])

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
