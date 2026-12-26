export type CoachSchedule = {
  time: string
  dismissedDay: string | null
}

export const COACH_CHANGE = 'jarvis:daily-coach-change'
export const COACH_KEY = 'jarvis.local-daily-coach.v1'
export const validCoachTime = (time: string): boolean => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)

export function parseSchedule(raw: string | null): CoachSchedule | null {
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (value === null || typeof value !== 'object' || !('time' in value)) return null
    if (typeof value.time !== 'string' || !validCoachTime(value.time)) return null
    if (!('dismissedDay' in value)) return null
    const day = value.dismissedDay
    if (day !== null && (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day))) return null
    return { time: value.time, dismissedDay: day }
  } catch {
    return null
  }
}

export function localStudyDay(now: Date): string {
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
}

export function isBriefDue(schedule: CoachSchedule | null, now: Date): boolean {
  if (!schedule || schedule.dismissedDay === localStudyDay(now)) return false
  const localTime = [now.getHours(), now.getMinutes()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  return localTime >= schedule.time
}

export type CoachMetrics = { waiting: boolean; eligible: number; verified: number }

type BriefCopy = {
  waiting: () => string
  reviews: (count: number) => string
  next: () => string
  summary: (verified: number, next: string) => string
}
const englishBrief: BriefCopy = {
  waiting: () => 'Finish the waiting recall gate before starting a new block.',
  reviews: (count) =>
    `Review up to ${count} due ${count === 1 ? 'card' : 'cards'} before starting new material.`,
  next: () => 'Choose the next study block in your plan and finish it with recall.',
  summary: (verified, next) => `${verified} verified minutes today. ${next}`
}

export function makeBrief(
  { waiting, eligible, verified }: CoachMetrics,
  copy: BriefCopy = englishBrief
): string {
  const next = waiting ? copy.waiting() : eligible > 0 ? copy.reviews(eligible) : copy.next()
  return copy.summary(verified, next)
}
