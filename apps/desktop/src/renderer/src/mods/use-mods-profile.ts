import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { readTheme, type ThemeV2 } from './theme-profile'
import { readLocale, type Locale } from '../i18n/catalogue'

export type ModsProfile = {
  today_priority: 'balanced' | 'plan-first' | 'review-first'
  reader_default_zoom: 'fit' | '100' | '125'
  reader_density: 'comfortable' | 'compact'
}

export type ModsProfileState = {
  profile: ModsProfile
  ready: boolean
  initialProfile: ModsProfile | null
  theme: ThemeV2 | null
  locale: Locale
  refresh: () => void
}

const DEFAULT: ModsProfile = {
  today_priority: 'balanced',
  reader_default_zoom: 'fit',
  reader_density: 'comfortable'
}

function readProfile(response: unknown): {
  profile: ModsProfile
  theme: ThemeV2 | null
  locale: Locale
} {
  const fallback = { profile: DEFAULT, theme: null, locale: 'en' as const }
  if (!response || typeof response !== 'object' || !('profile' in response)) return fallback
  const profile = response.profile
  if (!profile || typeof profile !== 'object') return fallback
  if (
    !('today_priority' in profile) ||
    !('reader_default_zoom' in profile) ||
    !('reader_density' in profile)
  )
    return fallback
  const { today_priority, reader_default_zoom, reader_density } = profile
  if (
    (today_priority !== 'balanced' &&
      today_priority !== 'plan-first' &&
      today_priority !== 'review-first') ||
    (reader_default_zoom !== 'fit' &&
      reader_default_zoom !== '100' &&
      reader_default_zoom !== '125') ||
    (reader_density !== 'comfortable' && reader_density !== 'compact')
  )
    return fallback
  // A proposal is never a profile. Only this closed subset of the committed
  // local response can influence presentation.
  return {
    profile: { today_priority, reader_default_zoom, reader_density },
    theme: readTheme('theme' in profile ? profile.theme : null),
    locale: readLocale('locale' in profile ? profile.locale : null)
  }
}

export function useModsProfile(): ModsProfileState {
  const [committed, setCommitted] = useState<{
    profile: ModsProfile
    theme: ThemeV2 | null
    locale: Locale
  }>({
    profile: DEFAULT,
    theme: null,
    locale: 'en'
  })
  const [initialProfile, setInitialProfile] = useState<ModsProfile | null>(null)
  const generation = useRef(0)
  const refresh = useCallback(() => {
    const ticket = ++generation.current
    void api<unknown>('GET', '/mods')
      .then(readProfile)
      .catch(() => ({ profile: DEFAULT, theme: null, locale: 'en' as const }))
      .then((next) => {
        if (generation.current !== ticket) return
        setCommitted(next)
        setInitialProfile((previous) => previous ?? next.profile)
      })
  }, [])
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    refresh()
    window.addEventListener('jarvis:mods-changed', refresh)
    return () => {
      invalidate()
      window.removeEventListener('jarvis:mods-changed', refresh)
    }
  }, [refresh, invalidate])
  return { ...committed, initialProfile, ready: initialProfile !== null, refresh }
}
