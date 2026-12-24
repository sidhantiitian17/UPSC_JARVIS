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

export type CoachMetrics = { waiting: boolean; due: number; allowance: number; verified: number }

export function makeBrief({ waiting, due, allowance, verified }: CoachMetrics): string {
  const reviews = Math.min(due, allowance)
  const next = waiting
    ? 'Finish the waiting recall gate before starting a new block.'
    : reviews > 0
      ? `Review up to ${reviews} due ${reviews === 1 ? 'card' : 'cards'} before starting new material.`
      : 'Choose the next study block in your plan and finish it with recall.'
  return `${verified} verified minutes today. ${next}`
}
