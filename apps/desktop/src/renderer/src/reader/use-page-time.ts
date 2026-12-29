import { useEffect, useRef } from 'react'
import { api } from '../api/client'

export const IDLE_MS = 120_000
const TICK_MS = 1000
const REPORT_MS = 15_000
/** A longer gap between ticks means that the computer slept or the window was suspended. */
const MAX_GAP_MS = 5000
const MAX_REPORT_MS = 120_000
const INPUT = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

/**
 * Reports how long this page was really in use: `active` (loaded and not locked), the window visible,
 * and some input in the last two minutes.
 */
export function usePageTime(
  documentId: number,
  page: number,
  active: boolean,
  onSaved: () => void
): void {
  const saved = useRef(onSaved)
  useEffect(() => {
    saved.current = onSaved
  })
  useEffect(() => {
    if (!active) return
    let last = performance.now()
    let input = last
    let pending = 0
    let tried = last
    const report = (): void => {
      const ms = Math.min(Math.round(pending), MAX_REPORT_MS)
      if (ms < TICK_MS) return
      // Keep any backed-up time over one report's cap for the next report.
      pending -= ms
      tried = performance.now()
      api('POST', `/reader-marks/documents/${documentId}/time`, { page, ms })
        .then(() => saved.current())
        .catch(() => {
          pending += ms // tried again with the next report; after leaving the page it is lost
        })
    }
    const tick = (): void => {
      const now = performance.now()
      const gap = now - last
      last = now
      if (document.visibilityState === 'visible' && now - input < IDLE_MS && gap <= MAX_GAP_MS)
        pending += gap
      // After a failed report the time waits for the next turn instead of being sent every second.
      if (now - tried >= REPORT_MS) report()
    }
    const onInput = (): void => {
      input = performance.now()
    }
    const onVisibility = (): void => {
      tick()
      if (document.visibilityState !== 'visible') report()
    }
    const timer = setInterval(tick, TICK_MS)
    for (const name of INPUT) window.addEventListener(name, onInput, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      for (const name of INPUT) window.removeEventListener(name, onInput)
      document.removeEventListener('visibilitychange', onVisibility)
      tick()
      report()
    }
  }, [documentId, page, active])
}
