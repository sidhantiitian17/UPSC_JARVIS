import { useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react'
import { useGate } from '../gate/gate-host'
import { useTimer } from '../timer/timer-context'
import { useDistractionFree } from '../timer/distraction-free'

/** The page's place in full screen. It stays the same element, so the open page is never reloaded. */
export const FULL_PANE =
  'fixed inset-x-0 top-14 bottom-0 z-30 grid place-items-center bg-surface-2 p-6 text-center text-sm text-muted'

export type FullPage = {
  active: boolean
  canEnter: boolean
  enter: (event: MouseEvent<HTMLButtonElement>) => void
  leave: () => void
}

/**
 * Full screen for a page that is drawn over the app. Escape leaves from the app and, through
 * `onEscape`, from inside the page. It never outlives `open`: with no page there is nothing to show.
 */
export function useFullPage(
  open: boolean,
  onEscape?: (listener: () => void) => () => void,
  onFullscreenToggle?: (listener: () => void) => () => void
): FullPage {
  const { active, enter: enterFrame, leave } = useDistractionFree()
  // An explicit full-page action adopts the window body, never a video or another frame.
  const tookWindow = useRef(false)
  const start = useCallback(() => {
    tookWindow.current = document.fullscreenElement === document.body
    enterFrame()
  }, [enterFrame])
  useEffect(() => {
    if (!active) return
    return () => {
      if (tookWindow.current && document.fullscreenElement === document.body)
        void document.exitFullscreen().catch(() => undefined)
      tookWindow.current = false
    }
  }, [active])
  const { annotationsLocked } = useGate()
  const { state } = useTimer()
  const blocked = annotationsLocked || state.status === 'expired'
  const allowed = open && !blocked
  const button = useRef<HTMLElement>(null)
  const enter = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      if (!allowed) return
      button.current = event.currentTarget
      start()
    },
    [allowed, start]
  )
  useEffect(() => leave, [leave]) // leaving the screen leaves full screen too
  // A recall/privacy lock or expired timer must remove the full pane before paint.
  useLayoutEffect(() => {
    if (active && !allowed) leave()
  }, [active, allowed, leave])
  const toggle = useCallback(() => {
    if (!allowed) return
    if (active) {
      leave()
      return
    }
    button.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    start()
  }, [active, allowed, leave, start])
  useEffect(() => {
    if (!open) return
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'F11') return
      event.preventDefault()
      if (!event.repeat) toggle()
    }
    window.addEventListener('keydown', key, true)
    const stop = onFullscreenToggle?.(toggle)
    return () => {
      window.removeEventListener('keydown', key, true)
      stop?.()
    }
  }, [open, onFullscreenToggle, toggle])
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
      if (back?.isConnected && !back.closest('[inert], [hidden]')) back.focus()
    }
  }, [active, leave, onEscape])
  return { active: active && allowed, canEnter: allowed, enter, leave }
}
