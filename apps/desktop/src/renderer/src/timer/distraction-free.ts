import { createContext, useCallback, useContext, useEffect, useState } from 'react'

const exitFullscreen = (): void => {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
}

export type DistractionFree = { active: boolean; enter: () => void; leave: () => void }

/** For a screen that has its own button for it. Null outside the app's frame. */
export const DistractionFreeContext = createContext<DistractionFree | null>(null)
export const useFrame = (): DistractionFree | null => useContext(DistractionFreeContext)

/** Full screen with the sidebar hidden. Escape always leaves. */
export function useDistractionFree(): DistractionFree {
  const [active, setActive] = useState(false)
  const leave = useCallback(() => {
    setActive(false)
    exitFullscreen()
  }, [])
  const enter = useCallback(() => {
    setActive(true)
    // Hiding the sidebar works even where full screen is refused.
    void document.documentElement.requestFullscreen?.()?.catch(() => undefined)
  }, [])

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
