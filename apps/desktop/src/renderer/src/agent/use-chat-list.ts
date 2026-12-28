import { useCallback, useEffect, useState } from 'react'

export const CHAT_LIST_KEY = 'jarvis.agent-chats-hidden.v1'
/** Below this width the list opens over the chat, so the chat keeps its room. */
const SMALL = '(width < 1200px)'

function read(): boolean {
  try {
    return localStorage.getItem(CHAT_LIST_KEY) === '1'
  } catch {
    return false
  }
}

/** Whether the saved chats are in view. The choice for a wide window survives a restart. */
export function useChatList(): {
  open: boolean
  over: boolean
  toggle: () => void
  picked: () => void
} {
  const [hidden, setHidden] = useState(read)
  const [over, setOver] = useState(() => window.matchMedia?.(SMALL).matches ?? false)
  const [overOpen, setOverOpen] = useState(false)

  useEffect(() => {
    const query = window.matchMedia?.(SMALL)
    if (!query) return
    const change = (): void => {
      setOver(query.matches)
      setOverOpen(false)
    }
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])

  const toggle = useCallback(() => {
    if (over) return setOverOpen((now) => !now)
    const next = !hidden
    setHidden(next)
    try {
      if (next) localStorage.setItem(CHAT_LIST_KEY, '1')
      else localStorage.removeItem(CHAT_LIST_KEY)
    } catch {
      // Without storage the choice only lasts until the app closes.
    }
  }, [hidden, over])
  const picked = useCallback(() => setOverOpen(false), [])
  return { open: over ? overOpen : !hidden, over, toggle, picked }
}
