import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  CrashEntry,
  CrashReportInput,
  CrashScope
} from '@jarvis/shared/src/ipc-ext/crash-recovery'

export const MAX_CRASH_LOG_BYTES = 64 * 1024
const MAX_CRASH_ENTRIES = 100
const MAX_MESSAGE_CHARS = 240
const MAX_STACK_FRAMES = 5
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

/**
 * Strips API keys, tokens, bearer headers, bot tokens, key=value secrets,
 * and long quoted user text (notes/answers) before storing or exporting.
 */
export function sanitizeErrorText(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let text = raw
  text = text.replace(/\bBearer\s+[^\s"'`,;]+/gi, 'Bearer [redacted]')
  text = text.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
  text = text.replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
  text = text.replace(/\bxox[baprs]-[A-Za-z0-9-]{6,}\b/g, '[redacted]')
  text = text.replace(/\bgh[pousr]_[A-Za-z0-9_]{8,}\b/g, '[redacted]')
  text = text.replace(/\bbot\d+:[A-Za-z0-9_-]{6,}\b/gi, '[redacted]')
  text = text.replace(
    /\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s"'`,;]+/gi,
    '$1=[redacted]'
  )
  // Strip long quoted strings that might contain notes or answer text.
  text = text.replace(/"[^"\n]{32,}"/g, '"[redacted]"')
  text = text.replace(/'[^'\n]{32,}'/g, "'[redacted]'")
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…` : text
}

function sanitizeStack(stack: unknown): string[] {
  if (typeof stack !== 'string') return []
  return stack
    .split(/\r?\n/)
    .map((line) => sanitizeErrorText(line))
    .filter((line) => line.length > 0)
    .slice(0, MAX_STACK_FRAMES)
}

function normalizeEntry(input: CrashReportInput, nowIso: string): CrashEntry {
  const scope: CrashScope =
    input.scope && VALID_SCOPES.has(input.scope) ? input.scope : 'app'
  const name =
    typeof input.name === 'string' && input.name.trim().length > 0
      ? sanitizeErrorText(input.name).slice(0, 64)
      : 'unknown'
  const errorName =
    typeof input.errorName === 'string' && input.errorName.trim().length > 0
      ? sanitizeErrorText(input.errorName).slice(0, 64)
      : 'Error'
  return {
    at: nowIso,
    scope,
    name,
    errorName,
    message: sanitizeErrorText(input.message),
    stackTop: sanitizeStack(input.stack)
  }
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

  const list = (): CrashEntry[] => {
    try {
      if (!existsSync(file)) return []
      const raw = readFileSync(file, 'utf-8')
      const out: CrashEntry[] = []
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed) as CrashEntry
          if (parsed && typeof parsed.at === 'string' && typeof parsed.name === 'string') {
            out.push(parsed)
          }
        } catch {
          // Skip malformed line without losing the rest of the log.
        }
      }
      return out
    } catch {
      return []
    }
  }

  const writeEntries = (entries: CrashEntry[]): void => {
    mkdirSync(dir, { recursive: true })
    let kept = entries.slice(-MAX_CRASH_ENTRIES)
    let serialized = kept.map((e) => JSON.stringify(e)).join('\n')
    if (serialized.length > 0) serialized += '\n'
    while (kept.length > 1 && Buffer.byteLength(serialized, 'utf-8') > MAX_CRASH_LOG_BYTES) {
      kept = kept.slice(1)
      serialized = kept.map((e) => JSON.stringify(e)).join('\n') + '\n'
    }
    const tmp = `${file}.tmp`
    writeFileSync(tmp, serialized, { mode: 0o600 })
    renameSync(tmp, file)
  }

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
    entries
  }
}
