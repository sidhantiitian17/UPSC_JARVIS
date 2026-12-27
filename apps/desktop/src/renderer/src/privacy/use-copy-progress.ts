import { useEffect, useState } from 'react'
import { formatSize, studyProfile } from './study-profile'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_BACKUP_MESSAGES } from '../i18n/screens/privacy-backup'
import { screenText } from '../i18n/screens/types'

/** How far a full copy or restore has come, asked once a second while one may run. */
export function useCopyProgress(active: boolean): string | null {
  const { locale } = useLocale()
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  useEffect(() => {
    const api = studyProfile()
    if (!active || !api) return
    let alive = true
    const timer = setInterval(() => {
      api
        .status()
        .then(({ job }) => {
          if (alive) setProgress(job ? { done: job.done, total: job.total } : null)
        })
        .catch(() => undefined)
    }, 1000)
    return () => {
      alive = false
      clearInterval(timer)
      setProgress(null)
    }
  }, [active])
  return progress
    ? screenText(PRIVACY_BACKUP_MESSAGES, locale, 'copying', {
        done: formatSize(progress.done),
        total: formatSize(progress.total)
      })
    : null
}
