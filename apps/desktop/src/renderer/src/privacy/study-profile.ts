import type { Locale } from '../i18n/catalogue'
import { PRIVACY_BACKUP_MESSAGES, type PrivacyBackupKey } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'
import type { StudyProfileApi, SwitchResult } from '@jarvis/shared/src/ipc-ext/study-profile'

/** Missing in a browser and in tests that do not need it. */
export function studyProfile(): StudyProfileApi | null {
  return window.jarvis?.ext?.['study-profile'] ?? null
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.ceil(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function switchMessage(
  result: SwitchResult,
  locale: Locale = 'en'
): { text: string; problem: boolean } {
  const t = (key: PrivacyBackupKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_BACKUP_MESSAGES, locale, key, vars)
  switch (result.kind) {
    case 'restarting':
      return { text: t('switchRestart'), problem: false }
    case 'cancelled':
      return { text: t('switchCancelled'), problem: false }
    case 'busy':
      return { text: t('switchBusy'), problem: true }
    case 'unavailable':
      return { text: t('switchUnavailable'), problem: true }
    default:
      return {
        text: t('switchRefused', { reason: result.message ?? t('switchChoose') }),
        problem: true
      }
  }
}
