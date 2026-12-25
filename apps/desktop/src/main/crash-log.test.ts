// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildSupportReport,
  createCrashLog,
  sanitizeErrorText,
  MAX_CRASH_LOG_BYTES
} from './crash-log'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-crash-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('crash-log (crash recovery)', () => {
  it('redacts API keys, bot tokens, bearer headers, and long quoted user text', () => {
    const raw =
      'Failed calling sk-1234567890abcdef1234567890 with Bearer my-secret-token and xoxb-999-888-aaa bot123456:ABC_def-1234567890 api_key=SUPERSECRET "This is my private UPSC Mains answer about federalism and cooperative governance"'
    const clean = sanitizeErrorText(raw)
    expect(clean).not.toContain('sk-1234567890abcdef1234567890')
    expect(clean).not.toContain('my-secret-token')
    expect(clean).not.toContain('xoxb-999-888-aaa')
    expect(clean).not.toContain('ABC_def-1234567890')
    expect(clean).not.toContain('SUPERSECRET')
    expect(clean).not.toContain('private UPSC Mains answer')
    expect(clean).toContain('[redacted]')
  })

  it('persists sanitized entries locally and enforces the 64 KB size cap', () => {
    const dir = tempDir()
    const log = createCrashLog(dir)
    for (let i = 0; i < 400; i++) {
      log.record({
        scope: 'screen',
        name: 'mains',
        errorName: 'TypeError',
        message: `Boom #${i} ` + 'x'.repeat(300) + ' sk-secretkeyvalue1234567890',
        stack: 'at Broken\nat Render\nat App\nat Root\nat Extra1\nat Extra2'
      })
    }

    const file = join(dir, 'crash-log.jsonl')
    expect(statSync(file).size).toBeLessThanOrEqual(MAX_CRASH_LOG_BYTES)
    const raw = readFileSync(file, 'utf-8')
    expect(raw).not.toContain('sk-secretkeyvalue1234567890')

    const entries = log.list()
    expect(entries.length).toBeGreaterThan(0)
    expect(entries[0].scope).toBe('screen')
    expect(entries[0].name).toBe('mains')
    expect(entries[0].stackTop.length).toBeLessThanOrEqual(5)
  })

  it('builds a local-only support report with no secrets and supports clearing', () => {
    const dir = tempDir()
    const log = createCrashLog(dir)
    log.record({
      scope: 'slot',
      name: 'quote-popup',
      errorName: 'Error',
      message: 'token=abcd1234567890'
    })

    const report = buildSupportReport({
      entries: log.list(),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      nodeVersion: '22.0.0',
      generatedAt: '2026-12-25T15:00:00.000Z'
    })
    expect(report.schema).toBe('jarvis-support-report-v1')
    expect(report.autoSent).toBe(false)
    expect(report.entries).toHaveLength(1)
    expect(JSON.stringify(report)).not.toContain('abcd1234567890')

    log.clear()
    expect(log.list()).toEqual([])
  })
})
