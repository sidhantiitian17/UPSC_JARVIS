import type { Locale } from '../i18n/catalogue'
import {
  BACKGROUND_PROGRESS_MESSAGES,
  type BackgroundProgressKey
} from '../i18n/screens/background-progress'
import { screenText } from '../i18n/screens/types'

export type BackgroundTaskKind =
  'mod-build' | 'ocr' | 'telegram-download' | 'official-download' | 'other'

export type BackgroundTaskState = 'running' | 'completed' | 'failed' | 'canceled'

export type CloseBehavior = 'stops' | 'resumes'

export type ProgressUnit = 'pages' | 'files' | 'mb' | 'steps'

export type BackgroundTask = {
  id: string
  kind: BackgroundTaskKind
  title: string
  state: BackgroundTaskState
  startedAt: number
  updatedAt: number
  current: number
  /** Units already done before the app first saw the task, such as pages read in an earlier run. */
  doneAtStart?: number
  /** Null when the true total is unknown (e.g. OpenCode mod builds). Never pass a safety cap here. */
  total: number | null
  /** Optional safety limit shown only for context, never used as a 100% denominator. */
  limit?: number | null
  unit?: ProgressUnit
  phase?: string
  closeBehavior: CloseBehavior
  error?: string
  cancelable?: boolean
}

export type EtaEstimate =
  | { kind: 'seconds'; value: number }
  | { kind: 'minutes'; value: number }
  | { kind: 'longer' }
  | { kind: 'unknown' }

/** Exact clamped percent ONLY when total is genuinely known and > 0. */
export function computePercent(task: BackgroundTask): number | null {
  if (task.total === null || !Number.isFinite(task.total) || task.total <= 0) return null
  const ratio = task.current / task.total
  return Math.max(0, Math.min(100, Math.round(ratio * 100)))
}

/** Formats honest progress text without ever pretending an arbitrary step limit is 100%. */
export function formatProgressSummary(task: BackgroundTask, locale: Locale = 'en'): string {
  const pct = computePercent(task)
  const unit = task.unit ?? 'steps'
  const units: Record<ProgressUnit, BackgroundProgressKey> = {
    pages: 'unitPages',
    files: 'unitFiles',
    mb: 'unitMb',
    steps: 'unitSteps'
  }
  // Preserve an unexpected raw event unit rather than crashing the strip.
  const unitLabel = Object.prototype.hasOwnProperty.call(units, unit)
    ? screenText(BACKGROUND_PROGRESS_MESSAGES, locale, units[unit])
    : String(unit)
  if (pct !== null && task.total !== null) {
    return screenText(BACKGROUND_PROGRESS_MESSAGES, locale, 'progressKnown', {
      current: task.current,
      total: task.total,
      unit: unitLabel,
      pct
    })
  }
  const base = screenText(
    BACKGROUND_PROGRESS_MESSAGES,
    locale,
    unit === 'steps' ? 'progressStep' : 'progressUnknown',
    {
      current: task.current,
      unit: unitLabel
    }
  )
  return task.phase ? `${base} · ${task.phase}` : base
}

/** Translate only the terminal state label. Keep the exact task title intact. */
export function formatTerminalAnnouncement(
  title: string,
  state: Exclude<BackgroundTaskState, 'running'>,
  locale: Locale
): string {
  const keys = {
    completed: 'announceCompleted',
    failed: 'announceFailed',
    canceled: 'announceCanceled'
  } as const
  return Object.prototype.hasOwnProperty.call(keys, state)
    ? screenText(BACKGROUND_PROGRESS_MESSAGES, locale, keys[state], { title })
    : `${title}: ${state}`
}

/**
 * Estimates approximate remaining time from current pace (when total is known)
 * or local historical duration. Never shows a fake countdown past zero.
 */
export function estimateEta(
  task: BackgroundTask,
  now: number,
  historicalDurationMs?: number | null
): EtaEstimate {
  if (task.state !== 'running') return { kind: 'unknown' }
  const elapsed = Math.max(0, now - task.startedAt)

  let remainingMs: number | null = null
  const earlier = task.doneAtStart ?? 0
  const doneNow = task.current - earlier
  if (task.total !== null && task.total > 0 && doneNow > 0) {
    const msPerUnit = elapsed / doneNow
    const unitsLeft = task.total - task.current
    if (unitsLeft < 0) return { kind: 'longer' }
    remainingMs = msPerUnit * unitsLeft
  } else if (
    // A past whole run says nothing about how long the rest of a part-done one takes.
    earlier === 0 &&
    typeof historicalDurationMs === 'number' &&
    Number.isFinite(historicalDurationMs) &&
    historicalDurationMs > 0
  ) {
    if (elapsed > historicalDurationMs) return { kind: 'longer' }
    remainingMs = historicalDurationMs - elapsed
  }

  if (remainingMs === null) return { kind: 'unknown' }
  const secs = Math.round(remainingMs / 1000)
  if (secs < 60) return { kind: 'seconds', value: Math.max(1, secs) }
  return { kind: 'minutes', value: Math.max(1, Math.round(secs / 60)) }
}
