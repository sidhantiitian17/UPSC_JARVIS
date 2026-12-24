import { IDLE, pause, tick, type TimerState } from './timer-machine'

export const TIMER_KEY = 'jarvis.timer.v1'

const NUMBERS = {
  running: ['totalMs', 'endsAt', 'segmentStart', 'bankedMs'],
  paused: ['totalMs', 'remainingMs', 'bankedMs'],
  expired: ['totalMs', 'focusedMs']
} as const

function isTimer(s: unknown): s is Exclude<TimerState, { status: 'idle' }> {
  if (!s || typeof s !== 'object') return false
  const t = s as Record<string, unknown>
  const fields = NUMBERS[t.status as keyof typeof NUMBERS]
  return (
    !!fields &&
    (t.kind === 'focus' || t.kind === 'break') &&
    fields.every((f) => Number.isFinite(t[f]))
  )
}

/** Remember the timer and when it was last seen alive. An idle timer is forgotten. */
export function saveTimer(state: TimerState, now: number): void {
  try {
    if (state.status === 'idle') localStorage.removeItem(TIMER_KEY)
    else localStorage.setItem(TIMER_KEY, JSON.stringify({ state, savedAt: now }))
  } catch {
    /* storage is a convenience; the timer keeps working without it */
  }
}

/** An unfinished block comes back paused at the last moment the app was alive. */
export function restoreTimer(): TimerState {
  try {
    const saved = JSON.parse(localStorage.getItem(TIMER_KEY) ?? 'null') as {
      state?: unknown
      savedAt?: unknown
    } | null
    const state = saved?.state
    const savedAt = saved?.savedAt
    if (!isTimer(state) || typeof savedAt !== 'number') return IDLE
    if (state.status !== 'running') return state
    const last = tick(state, savedAt)
    return last.status === 'running' ? pause(last, savedAt, 'idle') : last
  } catch {
    return IDLE
  }
}
