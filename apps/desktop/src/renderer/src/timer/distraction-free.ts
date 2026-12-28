import { useCallback, useEffect, useRef, useState } from 'react'

const exitFullscreen = (): void => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
}

/** Full screen with the sidebar hidden. Escape always leaves. */
export function useDistractionFree(): {
  active: boolean
  enter: () => void
  leave: () => void
} {
  const [active, setActive] = useState(false)
  // Full screen engages asynchronously; remember the latest wish so a request
  // that lands after leaving is undone instead of stranding the app full screen.
  const wanted = useRef(false)
  const leave = useCallback(() => {
    wanted.current = false
    setActive(false)
    exitFullscreen()
  }, [])
  const enter = useCallback(() => {
    wanted.current = true
    setActive(true)
    // Hiding the sidebar works even where full screen is refused.
    void document.documentElement
      .requestFullscreen?.()
      ?.then(() => {
        if (!wanted.current) exitFullscreen()
      })
      .catch(() => undefined)
  }, [])
  useEffect(() => leave, [leave])

  useEffect(() => {
    if (!active) return
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') leave()
    }
    const change = (): void => {
      if (!document.fullscreenElement) leave()
    }
    window.addEventListener('keydown', key, true) // capture, so nothing can swallow it
    document.addEventListener('fullscreenchange', change)
    return () => {
      window.removeEventListener('keydown', key, true)
      document.removeEventListener('fullscreenchange', change)
    }
  }, [active, leave])

  return { active, enter, leave }
}
