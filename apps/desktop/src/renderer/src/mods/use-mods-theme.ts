import { useEffect } from 'react'
import { useModsProfile } from './use-mods-profile'
import { applyTheme } from './theme-profile'

/** Root-owned visual state follows only the local committed profile. */
export function useModsTheme(): void {
  const { theme } = useModsProfile()
  useEffect(() => {
    const root = document.documentElement
    applyTheme(root, theme)
    return () => applyTheme(root, null)
  }, [theme])
}
