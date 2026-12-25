import type { components } from '@jarvis/shared'
import { api, type StudySession } from '../api/client'
import { pausesUntil, type TimerState } from '../timer/timer-machine'

export type Quality = components['schemas']['Quality']
export type PauseLog = components['schemas']['PauseLog']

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
