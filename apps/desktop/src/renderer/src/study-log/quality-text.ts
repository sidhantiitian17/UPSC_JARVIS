import type { PauseLog, Quality } from './session-api'

export function duration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 s'
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const times = (count: number, what: string): string => `${count} ${what}${count === 1 ? '' : 's'}`

export function pauseSummary(p: PauseLog): string {
  const parts = [
    (p.user_count > 0 || p.user_seconds > 0) &&
      `${times(p.user_count, 'pause')} (${duration(p.user_seconds)})`,
    (p.idle_count > 0 || p.idle_seconds > 0) &&
      `${times(p.idle_count, 'idle pause')} (${duration(p.idle_seconds)})`
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : 'No pauses'
}

export function qualityLabel(q: Quality): string {
  if (q.status === 'scored') return `${q.score}/100`
  return q.status === 'too_short' ? 'Too short to score' : 'Not recorded'
}

/** The numbers behind one score. */
export function qualityReason(q: Quality): string {
  if (q.status === 'not_recorded')
    return 'No focus timer record exists for this session, so its pauses and quality are not known.'
  const base = `${duration(q.focused_seconds ?? 0)} focused of ${duration(q.elapsed_seconds ?? 0)}`
  const pauses = q.pauses ? pauseSummary(q.pauses) : 'No pauses'
  const points = q.status === 'scored' && q.pause_points ? `, ${q.pause_points} points off` : ''
  const untimed =
    (q.untimed_seconds ?? 0) >= 60 ? `. ${duration(q.untimed_seconds ?? 0)} without the timer` : ''
  return `${base}. ${pauses}${points}${untimed}.`
}
