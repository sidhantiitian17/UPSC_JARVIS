import { getPlannerStatus, getProgress, getToday } from '../api/client'
import { remainingMs, type TimerState } from '../timer/timer-machine'

/** The only study data a mod can see. Pick fields by name so a new API field is never leaked. */
export async function modToday(): Promise<unknown> {
  const today = await getToday()
  return {
    verifiedMinutesToday: today.verified_minutes_today,
    verifiedMinutesWeek: today.verified_minutes_week,
    dueCards: today.due_cards,
    nextReading: today.next_block
      ? { title: today.next_block.title, page: today.next_block.page }
      : null
  }
}

export async function modPlan(): Promise<unknown> {
  const { committed_today: plan, yesterday } = await getPlannerStatus()
  return {
    today: plan
      ? {
          freeMinutes: plan.free_minutes,
          studyMinutes: plan.study_minutes,
          blocks: plan.blocks.map(({ kind, minutes, subject, reason }) => ({
            kind,
            minutes,
            subject: subject ?? null,
            reason
          }))
        }
      : null,
    yesterday: yesterday
      ? {
          committedMinutes: yesterday.committed_minutes,
          verifiedMinutes: yesterday.verified_minutes,
          missed: yesterday.missed
        }
      : null
  }
}

export async function modProgress(): Promise<unknown> {
  const progress = await getProgress()
  return {
    xp: progress.xp_total,
    level: progress.level,
    xpToNextLevel: progress.xp_to_next_level,
    streak: progress.streak,
    bestStreak: progress.best_streak
  }
}

export function modTimer(state: TimerState, now: number): unknown {
  return {
    status: state.status,
    kind: state.status === 'idle' ? null : state.kind,
    remainingSeconds:
      state.status === 'running' || state.status === 'paused'
        ? Math.ceil(remainingMs(state, now) / 1000)
        : 0
  }
}

/** Sent to frames as CSS variables without the `app-` prefix. */
const THEME_VARS = [
  'bg',
  'surface',
  'surface-2',
  'fg',
  'muted',
  'accent',
  'accent-fg',
  'info',
  'success',
  'warning',
  'danger',
  'line',
  'font'
]

export function modTheme(): Record<string, string> {
  const root = document.documentElement
  const style = getComputedStyle(root)
  const theme = Object.fromEntries(
    THEME_VARS.map((name) => [name, style.getPropertyValue(`--app-${name}`).trim()])
  )
  const scale = Number(root.dataset.appTextScale ?? 100)
  return {
    ...theme,
    text: `${(14 * scale) / 100}px`,
    scheme: root.dataset.theme === 'light' ? 'light' : 'dark'
  }
}
