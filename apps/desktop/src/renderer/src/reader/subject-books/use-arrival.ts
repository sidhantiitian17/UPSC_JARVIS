import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'
import { markRects } from '../text-marks'
import type { Arrival } from './topic-trail'

const ABOVE = 16

/** The start of a paragraph is enough to find it when the rest reads differently in the text layer. */
const starts = (words: string): string[] => [words, words.slice(0, 80), words.slice(0, 30)]

/** Brings the wanted lines into view once their page is drawn. Reading on is never pulled back. */
export function useArrival(
  first: Arrival | undefined,
  page: number,
  ready: boolean,
  refs: {
    scrollRef: RefObject<HTMLDivElement | null>
    stageRef: RefObject<HTMLDivElement | null>
    textRef: RefObject<HTMLDivElement | null>
  }
): (to: Arrival) => void {
  const { scrollRef, stageRef, textRef } = refs
  const [wanted, setWanted] = useState<Arrival | null>(first ?? null)

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const stage = stageRef.current
    const text = textRef.current
    if (!wanted || !ready || !scroller || !stage || !text) return
    setWanted(null) // spent, whether it is met below or the page was turned
    if (page !== wanted.page) return
    let top = wanted.scrollTop
    if (top === undefined) {
      top = 0
      for (const quote of wanted.words ? starts(wanted.words) : []) {
        const [rect] = markRects(text, stage, { quote, occurrence: wanted.occurrence ?? 0 })
        if (!rect) continue
        const drawn = stage.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        top = scroller.scrollTop + drawn + rect.top - ABOVE
        break
      }
    }
    scroller.scrollTop = Math.max(0, top)
  }, [wanted, ready, page, scrollRef, stageRef, textRef])

  return useCallback((to) => setWanted(to), [])
}
