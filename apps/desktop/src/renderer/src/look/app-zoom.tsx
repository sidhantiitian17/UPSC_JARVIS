import { useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useLocale } from '../i18n/locale-context'

const STEPS = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const
const NORMAL = 3
const LOCAL_ZOOM =
  '.reader-screen,input,textarea,select,[contenteditable]:not([contenteditable="false"])'
const messages = {
  en: {
    scale: 'App zoom',
    browser: 'App zoom is paused in Focus Browser to keep the study page and recall gate aligned.'
  },
  hi: {
    scale: 'ऐप ज़ूम',
    browser: 'Study page और Recall gate सही जगह रखने के लिए Focus Browser में ऐप ज़ूम बंद है।'
  }
} as const

/** Zoom only the app's DOM, not sandboxed native web guests or the PDF Reader's controls. */
export function AppZoom(): React.JSX.Element {
  const { pathname } = useLocation()
  const { locale } = useLocale()
  const route = pathname.toLowerCase()
  const browser = route === '/browser' || route.startsWith('/browser/')
  const current = useRef(NORMAL)
  const [level, setLevel] = useState(NORMAL)

  useLayoutEffect(() => {
    const root = document.documentElement
    const previous = root.style.zoom
    const apply = (index: number): void => {
      current.current = Math.max(0, Math.min(STEPS.length - 1, index))
      root.style.zoom = String(STEPS[current.current])
      setLevel(current.current)
    }
    // Native web guests are in separate Electron views. Never resize the renderer while
    // the Focus Browser is active; keep its existing coordinate system and gate intact.
    // Reset rather than restore after leaving: a closing guest may still be settling.
    if (browser) apply(NORMAL)
    else apply(current.current)
    const eligible = (event: MouseEvent | KeyboardEvent): boolean => {
      const target = event.target
      return (
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.defaultPrevented &&
        !(target instanceof Element && target.closest(LOCAL_ZOOM))
      )
    }
    const change = (event: Event, direction: number | 'reset'): void => {
      event.preventDefault()
      if (browser) return
      apply(direction === 'reset' ? NORMAL : current.current + direction)
    }
    const wheel = (event: WheelEvent): void => {
      if (!eligible(event) || event.deltaY === 0) return
      change(event, event.deltaY < 0 ? 1 : -1)
    }
    const key = (event: KeyboardEvent): void => {
      // Ctrl+Shift+= is the physical key for Ctrl+Plus on many keyboards.
      if (event.isComposing || event.repeat) return
      if (event.shiftKey && event.key !== '+') return
      if (
        !eligible(event) &&
        !(
          event.shiftKey &&
          event.key === '+' &&
          event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest(LOCAL_ZOOM))
        )
      )
        return
      if (event.key === '0') change(event, 'reset')
      else if (event.key === '=' || event.key === '+') change(event, 1)
      else if (event.key === '-') change(event, -1)
    }
    window.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key)
      root.style.zoom = previous
    }
  }, [browser])

  const copy = messages[locale]
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        browser || level !== NORMAL
          ? 'pointer-events-none fixed left-2 bottom-2 z-50 rounded-lg bg-surface px-2 py-1 text-xs text-muted'
          : 'sr-only'
      }
    >
      {browser ? copy.browser : `${copy.scale}: ${Math.round(STEPS[level] * 100)}%`}
    </div>
  )
}
