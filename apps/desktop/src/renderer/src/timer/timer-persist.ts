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
    (t.status !== 'paused' || t.reason === 'user' || t.reason === 'idle') &&
    fields.every((f) => Number.isFinite(t[f]) && (t[f] as number) >= 0)
  )
}

const PAUSE_FIELDS = ['userCount', 'userMs', 'idleCount', 'idleMs'] as const

/** Damaged pause data becomes "not recorded"; the timer itself is still restored. */
function withCheckedPauses(s: TimerState): TimerState {
  if (s.status === 'idle') return s
  const saved = s.pauses as Record<string, unknown> | null | undefined
  const good =
    !!saved &&
    PAUSE_FIELDS.every((f) => Number.isFinite(saved[f]) && (saved[f] as number) >= 0) &&
    (s.status !== 'paused' || Number.isFinite(s.pausedAt))
  return good ? s : { ...s, pauses: undefined }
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
    const raw = saved?.state
    const savedAt = saved?.savedAt
    if (!isTimer(raw) || typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt < 0)
      return IDLE
    const state = withCheckedPauses(raw)
    if (state.status !== 'running') return state
    const last = tick(state, savedAt)
    return last.status === 'running' ? pause(last, savedAt, 'idle') : last
  } catch {
    return IDLE
  }
}
