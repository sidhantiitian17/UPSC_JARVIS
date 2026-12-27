import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePageTime } from './use-page-time'

const post = vi.fn()
let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  post.mockReset().mockResolvedValue({ status: 200, body: { credited_ms: 1 } })
  ;(window as unknown as { jarvis: unknown }).jarvis = { api: post }
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete (window as unknown as { jarvis?: unknown }).jarvis
})

const reported = (page?: number): number =>
  post.mock.calls
    .filter(([r]) => page === undefined || r.body.page === page)
    .reduce((sum, [r]) => sum + r.body.ms, 0)

const start = (page = 4, active = true): ReturnType<typeof renderHook<void, Props>> =>
  renderHook((p: Props) => usePageTime(7, p.page, p.active, () => undefined), {
    initialProps: { page, active }
  })
type Props = { page: number; active: boolean }

describe('usePageTime', () => {
  it('reports visible time and gives each page its own', async () => {
    const { rerender, unmount } = start()
    await vi.advanceTimersByTimeAsync(20_000)
    rerender({ page: 5, active: true })
    await vi.advanceTimersByTimeAsync(3000)
    unmount()
    expect(post.mock.calls[0][0].path).toBe('/reader-marks/documents/7/time')
    expect(reported(4)).toBe(20_000)
    expect(reported(5)).toBe(3000)
  })

  it('adds nothing while hidden or not active', async () => {
    const { rerender, unmount } = start()
    await vi.advanceTimersByTimeAsync(5000)
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(reported()).toBe(5000)
    await vi.advanceTimersByTimeAsync(60_000)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    rerender({ page: 4, active: false })
    await vi.advanceTimersByTimeAsync(60_000)
    unmount()
    expect(reported()).toBe(5000)
  })

  it('stops two minutes after the last input and goes on with the next', async () => {
    const { unmount } = start()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reported()).toBeLessThanOrEqual(120_000)
    expect(reported()).toBeGreaterThan(100_000)
    const before = reported()
    window.dispatchEvent(new Event('pointermove'))
    await vi.advanceTimersByTimeAsync(30_000)
    unmount()
    expect(reported()).toBeGreaterThanOrEqual(before + 29_000)
  })

  it('does not count the time the computer slept', async () => {
    const { unmount } = start()
    await vi.advanceTimersByTimeAsync(2000)
    const clock = performance.now()
    vi.spyOn(performance, 'now').mockReturnValue(clock + 60_000)
    await vi.advanceTimersByTimeAsync(1000)
    unmount()
    expect(reported()).toBe(2000)
  })

  it('keeps time whose report failed for the next one', async () => {
    post.mockResolvedValueOnce({ status: 500, body: null })
    const { unmount } = start()
    await vi.advanceTimersByTimeAsync(20_000)
    unmount()
    expect(post.mock.calls.at(-1)![0].body.ms).toBe(20_000)
  })

  it('does not drop backed-up time over one report cap after a long outage', async () => {
    let failing = true
    let credited = 0
    post.mockImplementation(async (req: { body: { ms: number } }) => {
      if (failing) return { status: 500, body: null }
      credited += req.body.ms
      return { status: 200, body: { credited_ms: req.body.ms } }
    })
    const { unmount } = start()
    // Three minutes of reading while every report fails (input keeps it active).
    for (let minute = 0; minute < 3; minute++) {
      await vi.advanceTimersByTimeAsync(60_000)
      window.dispatchEvent(new Event('pointermove'))
    }
    failing = false
    await vi.advanceTimersByTimeAsync(40_000)
    unmount()
    // About 220s was read; one report may carry at most 120s, so the rest
    // must follow in later reports instead of being discarded.
    expect(credited).toBeGreaterThanOrEqual(215_000)
    expect(credited).toBeLessThanOrEqual(220_000)
  })
})
