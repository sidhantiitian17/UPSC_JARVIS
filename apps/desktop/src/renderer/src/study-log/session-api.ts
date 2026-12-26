import type { components } from '@jarvis/shared'
import { ApiError, api, type StudySession } from '../api/client'
import { pausesUntil, type TimerState } from '../timer/timer-machine'

export type Quality = components['schemas']['Quality']
export type PauseLog = components['schemas']['PauseLog']
export type StudyLog = components['schemas']['StudyLogOut']
export type LogEntry = components['schemas']['LogEntry']
export type StudyLogCsv = components['schemas']['StudyLogCsv']

export function problemDetail(error: unknown): string | undefined {
  const detail =
    error instanceof ApiError ? (error.body as { detail?: unknown } | null)?.detail : null
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object' && 'message' in detail) return String(detail.message)
  return undefined
}

export function problem(error: unknown): string {
  return (
    problemDetail(error) ??
    'That did not work. Check that the local service is running, then try again.'
  )
}

/** The pause record of the running focus block, or undefined when no focus timer ran. */
export function pauseLog(timer: TimerState, now: number): PauseLog | undefined {
  if (timer.status === 'idle' || timer.kind !== 'focus') return undefined
  const p = pausesUntil(timer, now)
  return (
    p && {
      user_count: p.userCount,
      user_seconds: Math.floor(p.userMs / 1000),
      idle_count: p.idleCount,
      idle_seconds: Math.floor(p.idleMs / 1000)
    }
  )
}

/** Sets the end bookmark together with what the focus timer recorded. */
export const finishSession = (
  id: number,
  end_chunk_id: number,
  focused_seconds: number | undefined,
  pauses: PauseLog | undefined
): Promise<StudySession> =>
  api('POST', `/sessions/${id}/end`, {
    end_chunk_id,
    focused_seconds,
    ...(pauses && { pauses })
  })
