import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ProgressHistoryMap } from '@jarvis/shared/src/ipc-ext/background-progress'

const FILE_NAME = 'background-progress-history.json'
const ALLOWED_KINDS = new Set([
  'mod-build',
  'ocr',
  'telegram-download',
  'official-download',
  'other'
])

function normalize(raw: unknown): ProgressHistoryMap {
  if (!raw || typeof raw !== 'object') return {}
  const out: ProgressHistoryMap = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (ALLOWED_KINDS.has(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k] = Math.round(v)
    }
  }
  return out
}

/** Persists rolling average task durations locally in userData for approximate ETAs. */
export function createProgressHistoryStore(dir: string): {
  load: () => ProgressHistoryMap
  record: (kind: string, durationMs: number) => ProgressHistoryMap
} {
  const file = join(dir, FILE_NAME)

  const load = (): ProgressHistoryMap => {
    try {
      if (!existsSync(file)) return {}
      return normalize(JSON.parse(readFileSync(file, 'utf-8')) as unknown)
    } catch {
      return {}
    }
  }

  const record = (kind: string, durationMs: number): ProgressHistoryMap => {
    const current = load()
    if (!ALLOWED_KINDS.has(kind) || !Number.isFinite(durationMs) || durationMs <= 0) {
      return current
    }
    const prev = current[kind]
    current[kind] = prev ? Math.round((prev + durationMs) / 2) : Math.round(durationMs)
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(current, null, 2), { mode: 0o600 })
    renameSync(tmp, file)
    return current
  }

  return { load, record }
}
