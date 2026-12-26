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
export function formatProgressSummary(task: BackgroundTask): string {
  const pct = computePercent(task)
  const unit = task.unit ?? 'steps'
  if (pct !== null && task.total !== null) {
    const unitLabel = unit === 'mb' ? 'MB' : unit
    return `${task.current} of ${task.total} ${unitLabel} (${pct}%)`
  }
  const base = unit === 'steps' ? `Step ${task.current}` : `${task.current} ${unit}`
  return task.phase ? `${base} · ${task.phase}` : base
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
