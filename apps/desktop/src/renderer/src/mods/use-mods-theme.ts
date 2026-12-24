import { useEffect } from 'react'
import { useModsProfile } from './use-mods-profile'
import { applyTheme } from './theme-profile'
import type { Locale } from '../i18n/catalogue'

/** Root-owned visual state follows only the local committed profile. */
export function useModsTheme(): Locale {
  const { theme, locale } = useModsProfile()
  useEffect(() => {
    const root = document.documentElement
    applyTheme(root, theme)
    return () => applyTheme(root, null)
  }, [theme])
  return locale
}
