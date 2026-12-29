import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  CrashEntry,
  CrashReportInput,
  CrashScope
} from '@jarvis/shared/src/ipc-ext/crash-recovery'

export const MAX_CRASH_LOG_BYTES = 64 * 1024
const MAX_CRASH_ENTRIES = 100
const FILE_NAME = 'crash-log.jsonl'

export type SupportReport = {
  schema: 'jarvis-support-report-v1'
  autoSent: false
  generatedAt: string
  note: string
  appVersion: string
  platform: string
  arch: string
  nodeVersion: string
  entries: CrashEntry[]
}

const VALID_SCOPES = new Set<CrashScope>(['screen', 'slot', 'app'])

// Only built-in diagnostic labels may be persisted. Do not infer safety from a
// string's syntax: even a short, unquoted label can be private study text.
const SCREEN_NAMES = new Set([
  'today',
  'study',
  'syllabus',
  'pyq',
  'mains',
  'ca',
  'interview',
  'browser',
  'insights',
  'mods',
  'agent',
  'settings',
  'pyq-question',
  'ca-topic',
  'not-found'
])
const SLOT_NAMES = new Set([
  'app-upgrades',
  'answer-method',
  'day-thirty',
  'focus-day',
  'preparation',
  'home-facts',
  'opinion-drafts',
  'room',
  'essay-check',
  'essay-reading',
  'topper-method',
  'topper-answers',
  'after-mock',
  'sure-mistakes',
  'crash-report-card',
  'look',
  'ai-and-chats',
  'exam-calendar',
  'study-log',
  'official-downloads',
  'telegram-library',
  'ask-books',
  'spoken-doubt',
  'telegram-inbox',
  'foundation-links',
  'quote-popup',
  'vault-due-dates',
  'first-run'
])
const ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'EvalError',
  'AggregateError'
])

function normalizeEntry(input: CrashReportInput, at: string): CrashEntry {
  const scope: CrashScope = input.scope && VALID_SCOPES.has(input.scope) ? input.scope : 'app'
  const allowedNames = scope === 'screen' ? SCREEN_NAMES : scope === 'slot' ? SLOT_NAMES : null
  return {
    at,
    scope,
    name: input.name && allowedNames?.has(input.name) ? input.name : 'unknown',
    errorName: input.errorName && ERROR_NAMES.has(input.errorName) ? input.errorName : 'Error',
    // Regex-based redaction cannot rule out arbitrary notes or answer text.
    // Keep the existing schema but omit every free-text diagnostic.
    message: '[redacted]',
    stackTop: []
  }
}

function readEntry(raw: unknown): CrashEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const entry = raw as CrashEntry
  if (typeof entry.at !== 'string') return null
  const date = new Date(entry.at)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== entry.at) return null
  return normalizeEntry(entry, entry.at)
}

function serializeEntries(entries: CrashEntry[]): string {
  return entries.length ? entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n' : ''
}

function boundedEntries(entries: CrashEntry[]): CrashEntry[] {
  let kept = entries.slice(-MAX_CRASH_ENTRIES)
  while (
    kept.length > 0 &&
    Buffer.byteLength(serializeEntries(kept), 'utf-8') > MAX_CRASH_LOG_BYTES
  ) {
    kept = kept.slice(1)
  }
  return kept
}

/** Local, size-limited, redacted JSONL crash log. Never sends data over the network. */
export function createCrashLog(
  dir: string,
  now: () => Date = () => new Date()
): {
  record: (input: CrashReportInput) => CrashEntry
  list: () => CrashEntry[]
  clear: () => void
} {
  const file = join(dir, FILE_NAME)

  const writeEntries = (entries: CrashEntry[]): void => {
    mkdirSync(dir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, serializeEntries(boundedEntries(entries)), { mode: 0o600 })
    renameSync(tmp, file)
  }

  const list = (): CrashEntry[] => {
    try {
      if (!existsSync(file)) return []
      const raw = readFileSync(file, 'utf-8')
      const out: CrashEntry[] = []
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue
        try {
          const entry = readEntry(JSON.parse(line))
          if (entry) out.push(entry)
        } catch {
          // Skip malformed line without losing the rest of the log.
        }
      }
      const kept = boundedEntries(out)
      if (raw !== serializeEntries(kept)) {
        try {
          writeEntries(kept)
        } catch {
          // Even if a legacy file cannot be rewritten, never return its raw details.
        }
      }
      return kept
    } catch {
      return []
    }
  }

  // Scrub a previous version's local log at startup, not just on the next crash.
  list()

  const record = (input: CrashReportInput): CrashEntry => {
    const entry = normalizeEntry(input ?? {}, now().toISOString())
    const entries = list()
    entries.push(entry)
    writeEntries(entries)
    return entry
  }

  const clear = (): void => {
    try {
      if (existsSync(file)) rmSync(file, { force: true })
    } catch {
      // Best-effort clear.
    }
  }

  return { record, list, clear }
}

/** Builds a clean, local-only support report JSON object safe for manual sharing. */
export function buildSupportReport({
  entries,
  appVersion,
  platform,
  arch,
  nodeVersion,
  generatedAt = new Date().toISOString()
}: {
  entries: CrashEntry[]
  appVersion: string
  platform: string
  arch: string
  nodeVersion: string
  generatedAt?: string
}): SupportReport {
  return {
    schema: 'jarvis-support-report-v1',
    autoSent: false,
    generatedAt,
    note: 'Contains no API keys, tokens, notes, or answer text. Saved locally only when requested by the user.',
    appVersion,
    platform,
    arch,
    nodeVersion,
    entries: boundedEntries(
      entries.map(readEntry).filter((entry): entry is CrashEntry => entry !== null)
    )
  }
}
