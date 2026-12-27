import { useEffect, useState } from 'react'
import {
  BACKGROUND_PROGRESS_MESSAGES,
  type BackgroundProgressKey
} from '../i18n/screens/background-progress'
import { useLocale } from '../i18n/locale-context'
import { screenText } from '../i18n/screens/types'
import { useOptionalBackgroundProgress } from '../background-progress/progress-context'
import {
  computePercent,
  estimateEta,
  formatProgressSummary,
  type BackgroundTask
} from '../background-progress/progress-model'
import { Button } from './ui/button'

type Copy = (key: BackgroundProgressKey, vars?: Record<string, string | number>) => string

function etaText(copy: Copy, task: BackgroundTask, now: number, historicalMs?: number): string {
  const eta = estimateEta(task, now, historicalMs)
  if (eta.kind === 'seconds') {
    return copy('etaAboutSeconds', { value: eta.value })
  }
  if (eta.kind === 'minutes') {
    return copy('etaAboutMinutes', { value: eta.value })
  }
  if (eta.kind === 'longer') return copy('etaLonger')
  return copy('etaUnknown')
}

function stateBadge(copy: Copy, state: BackgroundTask['state']): string {
  if (state === 'completed') return copy('stateCompleted')
  if (state === 'failed') return copy('stateFailed')
  if (state === 'canceled') return copy('stateCanceled')
  return ''
}

export function BackgroundProgressStrip({
  compact = false
}: {
  compact?: boolean
}): React.JSX.Element | null {
  const { locale } = useLocale()
  const copy: Copy = (key, vars) => screenText(BACKGROUND_PROGRESS_MESSAGES, locale, key, vars)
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
      aria-label={copy('regionLabel')}
      className="mb-4 flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 text-sm"
    >
      {/* Only announce state transitions (done/failed/canceled), never every progress tick. */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>

      {tasks.map((task) => {
        const pct = computePercent(task)
        const running = task.state === 'running'
        const badge = stateBadge(copy, task.state)
        const showCancel = running && task.cancelable && canCancel(task.id)

        return (
          <div key={task.id} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                <span className="truncate font-semibold text-fg">{task.title}</span>
                {running ? (
                  <span className="text-xs text-muted">{formatProgressSummary(task, locale)}</span>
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
                    {etaText(copy, task, Math.max(now, task.updatedAt), historyMs[task.kind])}
                  </span>
                )}
                {showCancel && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={copy('cancelAria', { title: task.title })}
                    onClick={() => cancelTask(task.id)}
                  >
                    {copy('cancel')}
                  </Button>
                )}
                {!running && (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={copy('dismissAria', { title: task.title })}
                    onClick={() => dismissTask(task.id)}
                  >
                    {copy('dismiss')}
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
                {copy('keepOpen')}{' '}
                {task.closeBehavior === 'resumes' ? copy('closeResumes') : copy('closeStops')}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}
