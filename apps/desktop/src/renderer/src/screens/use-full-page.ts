import { useCallback, useEffect, useRef, type MouseEvent } from 'react'
import { useDistractionFree } from '../timer/distraction-free'

/** The page's place in full screen. It stays the same element, so the open page is never reloaded. */
export const FULL_PANE =
  'fixed inset-x-0 top-14 bottom-0 z-30 grid place-items-center bg-surface-2 p-6 text-center text-sm text-muted'

export type FullPage = {
  active: boolean
  enter: (event: MouseEvent<HTMLButtonElement>) => void
  leave: () => void
}

/**
 * Full screen for a page that is drawn over the app. Escape leaves from the app and, through
 * `onEscape`, from inside the page. It never outlives `open`: with no page there is nothing to show.
 */
export function useFullPage(
  open: boolean,
  onEscape?: (listener: () => void) => () => void
): FullPage {
  const { active, enter: start, leave } = useDistractionFree()
  const button = useRef<HTMLButtonElement>(null)
  const enter = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      button.current = event.currentTarget
      start()
    },
    [start]
  )
  useEffect(() => leave, [leave]) // leaving the screen leaves full screen too
  useEffect(() => {
    if (active && !open) leave()
  }, [active, open, leave])
  useEffect(() => {
    if (!active) return
    const stop = onEscape?.(leave)
    // The app's menu is behind the page: out of sight, so out of the keyboard's way.
    const menu = document.querySelectorAll('.shell-nav-rail, .shell-panel-toggle')
    menu.forEach((part) => part.setAttribute('inert', ''))
    const back = button.current
    return () => {
      stop?.()
      menu.forEach((part) => part.removeAttribute('inert'))
      back?.focus()
    }
  }, [active, leave, onEscape])
  return { active: active && open, enter, leave }
}
