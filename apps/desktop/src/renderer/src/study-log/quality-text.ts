import type { Locale } from '../i18n/catalogue'
import { STUDY_LOG_MESSAGES, type StudyLogMessageKey } from '../i18n/screens/study-log'
import { screenText } from '../i18n/screens/types'
import type { PauseLog, Quality } from './session-api'

type Vars = Record<string, string | number>
const copy = (locale: Locale, key: StudyLogMessageKey, vars?: Vars): string =>
  screenText(STUDY_LOG_MESSAGES, locale, key, vars)

export function duration(seconds: number, locale: Locale = 'en'): string {
  if (!Number.isFinite(seconds) || seconds <= 0)
    return copy(locale, 'qualitySeconds', { seconds: 0 })
  if (seconds < 60) return copy(locale, 'qualitySeconds', { seconds })
  const minutes = Math.round(seconds / 60)
  return minutes < 60
    ? copy(locale, 'qualityMinutes', { minutes })
    : copy(locale, 'qualityHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

export function pauseSummary(p: PauseLog, locale: Locale = 'en'): string {
  const parts = [
    (p.user_count > 0 || p.user_seconds > 0) &&
      copy(locale, p.user_count === 1 ? 'qualityUserPause' : 'qualityUserPauses', {
        count: p.user_count,
        duration: duration(p.user_seconds, locale)
      }),
    (p.idle_count > 0 || p.idle_seconds > 0) &&
      copy(locale, p.idle_count === 1 ? 'qualityIdlePause' : 'qualityIdlePauses', {
        count: p.idle_count,
        duration: duration(p.idle_seconds, locale)
      })
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : copy(locale, 'qualityNoPauses')
}

export function qualityLabel(q: Quality, locale: Locale = 'en'): string {
  if (q.status === 'scored') return q.score + '/100'
  return copy(locale, q.status === 'too_short' ? 'qualityTooShort' : 'qualityNotRecorded')
}

/** Presents the numbers behind one score without recalculating the receipt. */
export function qualityReason(q: Quality, locale: Locale = 'en'): string {
  if (q.status === 'not_recorded') return copy(locale, 'qualityNoRecord')
  const base = copy(locale, 'qualityFocusedOf', {
    focused: duration(q.focused_seconds ?? 0, locale),
    elapsed: duration(q.elapsed_seconds ?? 0, locale)
  })
  const pauses = q.pauses ? pauseSummary(q.pauses, locale) : copy(locale, 'qualityNoPauses')
  const points =
    q.status === 'scored' && q.pause_points
      ? copy(locale, 'qualityPointsOff', { points: q.pause_points })
      : ''
  const untimed =
    (q.untimed_seconds ?? 0) >= 60
      ? copy(locale, 'qualityUntimed', { duration: duration(q.untimed_seconds ?? 0, locale) })
      : ''
  return copy(locale, 'qualityDetails', { base, pauses, points, untimed })
}
