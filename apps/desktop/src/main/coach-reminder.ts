/** Session-only local schedule; deliberately has no sidecar, credential or provider API. */
type Deps = {
  available: boolean
  now: () => Date
  createTray: (time: string) => () => void
  notify: () => void
  startTimer: (job: () => void) => () => void
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})
function local(date: Date): { day: string; time: string } {
  const parts = Object.fromEntries(
    clock.formatToParts(date).map(({ type, value }) => [type, value])
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

export function isReminderTime(time: unknown): time is string {
  return typeof time === 'string' && TIME.test(time)
}

type ReminderController = {
  status: () => { available: boolean; active: boolean; time: string | null }
  keepRunning: () => boolean
  start: (requested: unknown) => boolean
  stop: () => void
}

export function createCoachReminder({
  available,
  now,
  createTray,
  notify,
  startTimer
}: Deps): ReminderController {
  let time: string | null = null
  let lastDay: string | null = null
  let activationDay: string | null = null
  let skipDay: string | null = null
  let destroyTray: (() => void) | null = null
  let stopTimer: (() => void) | null = null

  function tick(): void {
    if (time === null) return
    const current = local(now())
    if (
      current.time < time ||
      (activationDay !== null && current.day < activationDay) ||
      current.day === skipDay ||
      (lastDay !== null && current.day <= lastDay)
    )
      return
    lastDay = current.day
    try {
      notify()
    } catch {
      // OS delivery is not guaranteed; never loop or retry in the background.
    }
  }

  function stop(): void {
    time = null
    activationDay = null
    skipDay = null
    const timer = stopTimer
    const tray = destroyTray
    stopTimer = null
    destroyTray = null
    try {
      timer?.()
    } finally {
      // Even if native cleanup fails, the scheduler has already been revoked.
      try {
        tray?.()
      } catch {
        // Native tray failure must never block application shutdown.
      }
    }
  }

  return {
    status: () => ({ available, active: time !== null, time }),
    keepRunning: () => time !== null,
    start(requested: unknown): boolean {
      if (!available || time !== null || !isReminderTime(requested)) return false
      try {
        destroyTray = createTray(requested)
        const current = local(now())
        activationDay = current.day
        skipDay = current.time >= requested ? current.day : null
        time = requested
        stopTimer = startTimer(tick)
        return true
      } catch {
        stop()
        return false
      }
    },
    stop
  }
}

type ExistingWindow = {
  isMinimized: () => boolean
  restore: () => void
  show: () => void
  focus: () => void
}

export function reopenOrCreate(windows: ExistingWindow[], create: () => void): void {
  const window = windows[0]
  if (!window) {
    create()
    return
  }
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

export function quitOnLastWindow(platform: string, keepingReminder: boolean): boolean {
  return platform !== 'darwin' && !keepingReminder
}
