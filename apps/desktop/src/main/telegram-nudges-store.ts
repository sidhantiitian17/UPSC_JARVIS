import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeTelegramNudgeSettings, type TelegramNudgeSettings } from './telegram-nudges'

export type StoredTelegramNudgePrefs = TelegramNudgeSettings & {
  timeIst: string
  lastSentDay: string | null
}

const FILE_NAME = 'telegram-nudges.json'
const VALID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const VALID_DAY = /^\d{4}-\d{2}-\d{2}$/

export function normalizeTelegramNudgePrefs(raw: unknown): StoredTelegramNudgePrefs {
  const base = normalizeTelegramNudgeSettings(raw)
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const timeIst =
    typeof obj.timeIst === 'string' && VALID_TIME.test(obj.timeIst) ? obj.timeIst : '08:00'
  const lastSentDay =
    typeof obj.lastSentDay === 'string' && VALID_DAY.test(obj.lastSentDay) ? obj.lastSentDay : null
  return { ...base, timeIst, lastSentDay }
}

/** Stores ONLY non-secret Telegram nudge preferences in userData; bot token stays in safeStorage. */
export function createTelegramNudgeStore(dir: string): {
  load: () => StoredTelegramNudgePrefs
  save: (next: unknown) => StoredTelegramNudgePrefs
} {
  const file = join(dir, FILE_NAME)

  const load = (): StoredTelegramNudgePrefs => {
    try {
      if (!existsSync(file)) return normalizeTelegramNudgePrefs(undefined)
      return normalizeTelegramNudgePrefs(JSON.parse(readFileSync(file, 'utf-8')) as unknown)
    } catch {
      return normalizeTelegramNudgePrefs(undefined)
    }
  }

  const save = (next: unknown): StoredTelegramNudgePrefs => {
    const clean = normalizeTelegramNudgePrefs(next)
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(clean, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
    return clean
  }

  return { load, save }
}
