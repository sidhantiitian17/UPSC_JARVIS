import { useCallback, useState } from 'react'

export const SIDE_PANEL_KEY = 'jarvis.side-panel-hidden.v1'

function read(): boolean {
  try {
    return localStorage.getItem(SIDE_PANEL_KEY) === '1'
  } catch {
    return false
  }
}

/** Whether the side panel is hidden. The choice stays on this computer and survives a restart. */
export function useSidePanel(): { hidden: boolean; toggle: () => void } {
  const [hidden, setHidden] = useState(read)
  const toggle = useCallback(() => {
    const next = !hidden
    setHidden(next)
    try {
      if (next) localStorage.setItem(SIDE_PANEL_KEY, '1')
      else localStorage.removeItem(SIDE_PANEL_KEY)
      void window.jarvis?.ext?.['keep-choices']?.now().catch(() => undefined)
    } catch {
      // Without storage the choice only lasts until the app closes.
    }
  }, [hidden])
  return { hidden, toggle }
}
