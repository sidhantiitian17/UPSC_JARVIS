import { describe, expect, it } from 'vitest'
import {
  computePercent,
  estimateEta,
  formatProgressSummary,
  formatTerminalAnnouncement,
  type BackgroundTask
} from './progress-model'

function makeTask(overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    id: 'task-1',
    kind: 'ocr',
    title: 'Scanning Polity.pdf',
    state: 'running',
    startedAt: 0,
    updatedAt: 30_000,
    current: 3,
    total: 10,
    unit: 'pages',
    closeBehavior: 'stops',
    ...overrides
  }
}

describe('background progress model', () => {
  it('computes exact percent only when total is known and positive', () => {
    expect(computePercent(makeTask({ current: 3, total: 10 }))).toBe(30)
    expect(computePercent(makeTask({ current: 15, total: 10 }))).toBe(100)
    // OpenCode mod builds have an unknown total (80 is only a safety limit, never 100%).
    expect(
      computePercent(
        makeTask({ kind: 'mod-build', current: 16, total: null, limit: 80, unit: 'steps' })
      )
    ).toBeNull()
    expect(computePercent(makeTask({ current: 0, total: 0 }))).toBeNull()
  })

  it('formats honest progress summaries without treating a step limit as 100%', () => {
    expect(formatProgressSummary(makeTask({ current: 4, total: 12, unit: 'pages' }))).toBe(
      '4 of 12 pages (33%)'
    )
    expect(
      formatProgressSummary(
        makeTask({
          kind: 'mod-build',
          current: 16,
          total: null,
          limit: 80,
          unit: 'steps',
          phase: 'Writing widget'
        })
      )
    ).toBe('Step 16 · Writing widget')
    expect(
      formatProgressSummary(
        makeTask({
          kind: 'mod-build',
          current: 16,
          total: null,
          limit: 80,
          unit: 'steps'
        })
      )
    ).toBe('Step 16')
  })

  it('estimates approximate ETA from pace or local history and never counts down past zero', () => {
    // Pace: 3 of 10 in 30s => 10s/unit => 70s remaining (~1 or 2 min).
    const pace = estimateEta(makeTask({ startedAt: 0, current: 3, total: 10 }), 30_000)
    expect(pace).toEqual({ kind: 'minutes', value: 1 })

    // No pace yet and no history => unknown.
    expect(estimateEta(makeTask({ current: 0, total: 10 }), 5_000, null)).toEqual({
      kind: 'unknown'
    })

    // OpenCode unknown total with historical duration of 120s, 30s elapsed => ~2 min left.
    expect(
      estimateEta(makeTask({ kind: 'mod-build', current: 4, total: null }), 30_000, 120_000)
    ).toEqual({ kind: 'minutes', value: 2 })

    // Elapsed exceeds historical estimate => honest message, never negative or 0s countdown.
    expect(
      estimateEta(makeTask({ kind: 'mod-build', current: 10, total: null }), 150_000, 120_000)
    ).toEqual({ kind: 'longer' })
  })
})

it('localizes known and unknown units without changing numeric progress or raw phase', () => {
  expect(formatProgressSummary(makeTask({ current: 4, total: 12, unit: 'pages' }), 'hi')).toBe(
    '12 में से 4 पृष्ठ (33%)'
  )
  expect(
    formatProgressSummary(
      makeTask({ current: 16, total: null, limit: 80, unit: 'steps', phase: 'Raw status' }),
      'hi'
    )
  ).toBe('चरण 16 · Raw status')
})

it('preserves unexpected event labels without interpreting them as catalogue keys', () => {
  expect(
    formatProgressSummary(
      makeTask({ current: 2, total: null, unit: '__proto__' as BackgroundTask['unit'] }),
      'hi'
    )
  ).toBe('2 __proto__')
  expect(formatTerminalAnnouncement('Raw title', '__proto__' as 'completed', 'hi')).toBe(
    'Raw title: __proto__'
  )
})
