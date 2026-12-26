// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createProgressHistoryStore } from './progress-history-store'

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'jarvis-progress-'))
  dirs.push(d)
  return d
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('progress-history-store', () => {
  it('persists rolling average duration across restarts and ignores unknown kinds', () => {
    const dir = tempDir()
    const s1 = createProgressHistoryStore(dir)
    expect(s1.load()).toEqual({})
    s1.record('mod-build', 60_000)
    s1.record('mod-build', 120_000)
    s1.record('unknown-kind', 99_999)

    // Simulate restart with fresh store instance.
    const s2 = createProgressHistoryStore(dir)
    expect(s2.load()).toEqual({ 'mod-build': 90_000 })
  })
})
