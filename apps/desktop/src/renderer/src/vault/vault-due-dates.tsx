import { useEffect } from 'react'

async function refresh(): Promise<void> {
  try {
    await window.jarvis.api({ method: 'POST', path: '/vault/due-dates' })
  } catch {
    // The next refresh tries again, and Settings names any note that cannot be written.
  }
}

/** Reviews happen on Today: card files get their new due dates when the owner leaves it or the app. */
export default function VaultDueDates(): null {
  useEffect(() => {
    const leave = (): void => void refresh()
    window.addEventListener('blur', leave)
    return () => {
      window.removeEventListener('blur', leave)
      leave()
    }
  }, [])
  return null
}
