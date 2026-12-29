import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

const exitFullscreen = (): void => {
  if (document.fullscreenElement === document.documentElement)
    void document.exitFullscreen().catch(() => undefined)
}

export type DistractionFree = { active: boolean; enter: () => void; leave: () => void }

/** For a screen that has its own button for it. Null outside the app's frame. */
export const DistractionFreeContext = createContext<DistractionFree | null>(null)
export const useFrame = (): DistractionFree | null => useContext(DistractionFreeContext)

/** Full screen with the sidebar hidden. Escape always leaves. */
export function useDistractionFree(): DistractionFree {
  const [active, setActive] = useState(false)
  // Full screen engages asynchronously; remember the latest wish so a request
  // that lands after leaving is undone instead of stranding the app full screen.
  const wanted = useRef(false)
  const owned = useRef(false)
  const leave = useCallback(() => {
    wanted.current = false
    setActive(false)
    if (owned.current) exitFullscreen()
    owned.current = false
  }, [])
  const enter = useCallback(() => {
    wanted.current = true
    setActive(true)
    // Hiding the sidebar works even where full screen is refused.
    if (document.fullscreenElement) return
    void document.documentElement
      .requestFullscreen?.()
      ?.then(() => {
        if (!wanted.current) exitFullscreen()
        else owned.current = document.fullscreenElement === document.documentElement
      })
      .catch(() => undefined)
  }, [])
  useEffect(
    () => () => {
      wanted.current = false
      if (owned.current) exitFullscreen()
      owned.current = false
    },
    []
  )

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
