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
import type { BackgroundTask, BackgroundTaskKind } from './progress-model'

export const BACKGROUND_PROGRESS_EVENT = 'jarvis:background-progress'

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

// eslint-disable-next-line react-refresh/only-export-components -- paired event helper
export function dispatchBackgroundTask(task: BackgroundTask): void {
  window.dispatchEvent(new CustomEvent<BackgroundTask>(BACKGROUND_PROGRESS_EVENT, { detail: task }))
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

  const recordDuration = useCallback((task: BackgroundTask, endedAt: number): void => {
    const duration = Math.max(0, endedAt - task.startedAt)
    if (duration <= 0) return
    setHistoryMs((prev) => {
      const existing = prev[task.kind]
      const next = existing ? Math.round((existing + duration) / 2) : duration
      return { ...prev, [task.kind]: next }
    })
  }, [])

  const upsertTask = useCallback((task: BackgroundTask): void => {
    setTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === task.id)
      if (idx === -1) return [...prev, task]
      const copy = prev.slice()
      copy[idx] = task
      return copy
    })
  }, [])

  const transition = useCallback(
    (id: string, state: 'completed' | 'failed' | 'canceled', error?: string): void => {
      const now = Date.now()
      setTasks((prev) => {
        const target = prev.find((t) => t.id === id)
        if (!target) return prev
        if (state === 'completed') recordDuration(target, now)
        setAnnouncement(`${target.title}: ${state}`)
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

  useEffect(() => {
    const onEvent = (event: Event): void => {
      const detail = (event as CustomEvent<BackgroundTask>).detail
      if (detail && typeof detail.id === 'string') upsertTask(detail)
    }
    window.addEventListener(BACKGROUND_PROGRESS_EVENT, onEvent)
    return () => window.removeEventListener(BACKGROUND_PROGRESS_EVENT, onEvent)
  }, [upsertTask])

  const hasActiveTasks = useMemo(() => tasks.some((t) => t.state === 'running'), [tasks])

  // Warn once before closing while a background task is actively running; user can still close.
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
