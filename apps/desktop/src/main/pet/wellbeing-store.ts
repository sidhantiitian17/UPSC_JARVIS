import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeWellbeingSettings, type WellbeingSettings } from '@jarvis/shared'

const FILE_NAME = 'wellbeing.json'

/** Persists wellbeing preferences in userData; always fails closed to default off. */
export function createWellbeingStore(dir: string): {
  load: () => WellbeingSettings
  save: (next: unknown) => WellbeingSettings
} {
  const file = join(dir, FILE_NAME)

  const load = (): WellbeingSettings => {
    try {
      if (!existsSync(file)) return normalizeWellbeingSettings(undefined)
      const raw = JSON.parse(readFileSync(file, 'utf-8')) as unknown
      return normalizeWellbeingSettings(raw)
    } catch {
      return normalizeWellbeingSettings(undefined)
    }
  }

  const save = (next: unknown): WellbeingSettings => {
    const clean = normalizeWellbeingSettings(next)
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(clean, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
    return clean
  }

  return { load, save }
}
