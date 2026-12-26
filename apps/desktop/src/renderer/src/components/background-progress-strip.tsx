import { useEffect, useState } from 'react'
import { BACKGROUND_PROGRESS_EN } from '../i18n/screens/background-progress'
import { useOptionalBackgroundProgress } from '../background-progress/progress-context'
import {
  computePercent,
  estimateEta,
  formatProgressSummary,
  type BackgroundTask
} from '../background-progress/progress-model'
import { Button } from './ui/button'

function etaText(task: BackgroundTask, now: number, historicalMs?: number): string {
  const eta = estimateEta(task, now, historicalMs)
  if (eta.kind === 'seconds') {
    return BACKGROUND_PROGRESS_EN.etaAboutSeconds.replace('{value}', String(eta.value))
  }
  if (eta.kind === 'minutes') {
    return BACKGROUND_PROGRESS_EN.etaAboutMinutes.replace('{value}', String(eta.value))
  }
  if (eta.kind === 'longer') return BACKGROUND_PROGRESS_EN.etaLonger
  return BACKGROUND_PROGRESS_EN.etaUnknown
}

function stateBadge(state: BackgroundTask['state']): string {
  if (state === 'completed') return BACKGROUND_PROGRESS_EN.stateCompleted
  if (state === 'failed') return BACKGROUND_PROGRESS_EN.stateFailed
  if (state === 'canceled') return BACKGROUND_PROGRESS_EN.stateCanceled
  return ''
}

export function BackgroundProgressStrip({
  compact = false
}: {
  compact?: boolean
}): React.JSX.Element | null {
  const ctx = useOptionalBackgroundProgress()
  const [now, setNow] = useState<number>(() => Date.now())
  const active = Boolean(ctx?.hasActiveTasks)

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [active])

  if (!ctx || ctx.tasks.length === 0) return null
  const { tasks, historyMs, announcement, cancelTask, dismissTask, canCancel } = ctx

  return (
    <section
      aria-label={BACKGROUND_PROGRESS_EN.regionLabel}
      className="mb-4 flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 text-sm"
    >
      {/* Only announce state transitions (done/failed/canceled), never every progress tick. */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>

      {tasks.map((task) => {
        const pct = computePercent(task)
        const running = task.state === 'running'
        const badge = stateBadge(task.state)
        const showCancel = running && task.cancelable && canCancel(task.id)

        return (
          <div key={task.id} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                <span className="truncate font-semibold text-fg">{task.title}</span>
                {running ? (
                  <span className="text-xs text-muted">{formatProgressSummary(task)}</span>
                ) : (
                  <span className="text-xs font-medium text-muted">
                    {badge}
                    {task.error ? ` · ${task.error}` : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {running && !compact && (
                  <span className="text-xs text-muted">
                    {etaText(task, Math.max(now, task.updatedAt), historyMs[task.kind])}
                  </span>
                )}
                {showCancel && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={BACKGROUND_PROGRESS_EN.cancelAria.replace('{title}', task.title)}
                    onClick={() => cancelTask(task.id)}
                  >
                    {BACKGROUND_PROGRESS_EN.cancel}
                  </Button>
                )}
                {!running && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={BACKGROUND_PROGRESS_EN.dismissAria.replace('{title}', task.title)}
                    onClick={() => dismissTask(task.id)}
                  >
                    {BACKGROUND_PROGRESS_EN.dismiss}
                  </Button>
                )}
              </div>
            </div>

            {running && (
              <div
                role="progressbar"
                aria-label={task.title}
                aria-valuemin={0}
                aria-valuemax={100}
                {...(pct !== null ? { 'aria-valuenow': pct } : {})}
                className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
              >
                {pct !== null ? (
                  <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
                ) : (
                  <div className="h-full w-1/3 animate-pulse rounded-full bg-accent/70" />
                )}
              </div>
            )}

            {running && !compact && (
              <p className="text-xs text-muted">
                {BACKGROUND_PROGRESS_EN.keepOpen}{' '}
                {task.closeBehavior === 'resumes'
                  ? BACKGROUND_PROGRESS_EN.closeResumes
                  : BACKGROUND_PROGRESS_EN.closeStops}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}
