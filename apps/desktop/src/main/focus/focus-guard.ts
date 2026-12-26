import {
  classifyWindow,
  type FocusAppRule,
  type FocusCategory,
  type WindowInfo
} from '@jarvis/shared'

export type SampleContext = 'session' | 'planned'
export type Sample = { ts: string; category: FocusCategory; app: string; context: SampleContext }

/** Doomscroll detector config (M13.3), as reported by the sidecar. */
export type DoomscrollConfig = {
  enabled: boolean
  appRules: FocusAppRule[]
  plannedWindow: { start: string; end: string } | null
}

export const SAMPLE_INTERVAL_MS = 5000
const BATCH = 6 // post about every 30 seconds
const DISTRACTION_STREAK = 24 // 24 samples x 5 s = 2 minutes

type Deps = {
  activeWindow: () => Promise<WindowInfo | undefined>
  postSamples: (samples: Sample[]) => Promise<void>
  onDistraction: () => void
  now?: () => number
}

/**
 * Opt-in, local focus watcher with two separate opt-ins. Focus Guard samples only
 * while it is enabled AND a focus block is running; the doomscroll detector
 * samples only while it is enabled AND now is inside today's planned study window
 * (the sidecar re-validates that window before storing). Window titles are kept
 * in memory just long enough to classify them; only {ts, category, app, context}
 * is posted.
 */
export function createFocusGuard({
  activeWindow,
  postSamples,
  onDistraction,
  now = Date.now
}: Deps): {
  setEnabled: (on: boolean) => void
  setSessionActive: (on: boolean) => void
  setDoomscroll: (config: DoomscrollConfig) => void
  tick: () => Promise<void>
  flush: () => Promise<void>
  start: () => void
  stop: () => void
} {
  let generation = 0
  let enabled = false
  let sessionActive = false
  let doomscroll: DoomscrollConfig = { enabled: false, appRules: [], plannedWindow: null }
  let buffer: Sample[] = []
  let streak = 0
  let nudged = false
  let streakContext: SampleContext | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const flush = async (): Promise<void> => {
    if (buffer.length === 0) return
    const batch = buffer
    buffer = []
    try {
      await postSamples(batch)
    } catch {
      /* the sidecar is down: drop this batch, studying must never be interrupted */
    }
  }

  const resetStreak = (): void => {
    streak = 0
    nudged = false
    streakContext = null
  }

  /** Where a sample taken right now would belong, or null when sampling is not allowed. */
  const contextNow = (): SampleContext | null => {
    if (enabled && sessionActive) return 'session'
    if (doomscroll.enabled && doomscroll.plannedWindow) {
      const at = now()
      const start = Date.parse(doomscroll.plannedWindow.start)
      const end = Date.parse(doomscroll.plannedWindow.end)
      if (Number.isFinite(start) && Number.isFinite(end) && start <= at && at < end)
        return 'planned'
    }
    return null
  }

  return {
    setEnabled(on) {
      if (enabled !== on) generation++
      enabled = on
      if (!on) {
        buffer = buffer.filter((s) => s.context !== 'session')
        if (streakContext === 'session') resetStreak()
      }
    },
    setSessionActive(on) {
      const ended = sessionActive && !on
      if (sessionActive !== on) generation++
      sessionActive = on
      if (!on && streakContext === 'session') resetStreak()
      if (ended) void flush()
    },
    setDoomscroll(config) {
      const wasEnabled = doomscroll.enabled
      doomscroll = config
      if (wasEnabled && !config.enabled) {
        generation++
        buffer = buffer.filter((s) => s.context !== 'planned')
        if (streakContext === 'planned') resetStreak()
      }
    },
    async tick() {
      const context = contextNow()
      if (!context) return
      const started = generation
      let win: WindowInfo | undefined
      try {
        win = await activeWindow()
      } catch {
        return
      }
      if (!win || started !== generation || contextNow() !== context) return
      const category = classifyWindow(win, doomscroll.appRules)
      if (category === null) return // JARVIS / OpenPets: not sampled, streak unchanged
      buffer.push({
        ts: new Date(now()).toISOString(),
        category,
        app: win.app.slice(0, 80),
        context
      })
      if (category === 'distraction') {
        if (streakContext !== context) resetStreak()
        streakContext = context
        streak += 1
        if (streak >= DISTRACTION_STREAK && !nudged) {
          nudged = true
          onDistraction()
        }
      } else {
        resetStreak()
      }
      if (buffer.length >= BATCH) await flush()
    },
    flush,
    start() {
      if (timer) return
      timer = setInterval(() => void this.tick(), SAMPLE_INTERVAL_MS)
    },
    stop() {
      generation++
      if (timer) clearInterval(timer)
      timer = null
      void flush()
    }
  }
}
