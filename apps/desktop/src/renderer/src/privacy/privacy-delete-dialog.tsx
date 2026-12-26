import { useLayoutEffect, useRef } from 'react'
import type { PrivacySummary } from '../api/client'
import { Button } from '../components/ui/button'
import { useLocale } from '../i18n/locale-context'
import { PRIVACY_MESSAGES, type PrivacyMessageKey } from '../i18n/screens/privacy'
import { screenText } from '../i18n/screens/types'

type PrivacyId = PrivacySummary['categories'][number]['id'] | 'local_lecture_feed'

export type PrivacyDeleteRequest = Pick<
  PrivacySummary['categories'][number],
  'title' | 'count' | 'warning'
> & {
  id: PrivacyId
  onConfirm: (id: PrivacyId) => Promise<boolean>
}

export function PrivacyDeleteDialog({
  request,
  busy,
  onCancel,
  onConfirm
}: {
  request: PrivacyDeleteRequest
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const { locale } = useLocale()
  const t = (key: PrivacyMessageKey, vars?: Record<string, string | number>): string =>
    screenText(PRIVACY_MESSAGES, locale, key, vars)
  // The captured request stays unchanged. Only the app-authored local lecture label and
  // warning follow the current locale; server category titles and warnings stay verbatim.
  const title = request.id === 'local_lecture_feed' ? t('lectureDeleteTitle') : request.title
  const warning = request.id === 'local_lecture_feed' ? t('lectureDeleteWarning') : request.warning
  const dialog = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (busy) dialog.current?.focus()
    else dialog.current?.querySelector<HTMLButtonElement>('[data-privacy-keep]')?.focus()
  }, [busy])
  useLayoutEffect(() => {
    const redirect = (e: FocusEvent): void => {
      const scope = dialog.current
      if (scope && e.target instanceof Node && !scope.contains(e.target)) {
        if (busy) scope.focus()
        else dialog.current?.querySelector<HTMLButtonElement>('[data-privacy-keep]')?.focus()
      }
    }
    document.addEventListener('focusin', redirect)
    return () => document.removeEventListener('focusin', redirect)
  }, [busy])

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    e.stopPropagation()
    if (e.key === 'Escape' && !busy) {
      e.preventDefault()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    if (busy) {
      e.preventDefault()
      return
    }
    const first = dialog.current?.querySelector<HTMLButtonElement>('[data-privacy-remove]')
    const last = dialog.current?.querySelector<HTMLButtonElement>('[data-privacy-keep]')
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    } else if (document.activeElement === dialog.current) {
      e.preventDefault()
      ;(e.shiftKey ? last : first).focus()
    }
  }
  return (
    <div
      ref={dialog}
      role="alertdialog"
      aria-modal="true"
      aria-label={t('eraseDialog', { title })}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="study-confirm-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
    >
      <div className="study-confirm-content flex max-w-md flex-col gap-4 rounded-card bg-surface p-6">
        <p className="font-semibold">{t('eraseQuestion', { title, count: request.count })}</p>
        <p>{warning}</p>
        <div className="study-confirm-actions flex gap-2">
          <Button data-privacy-remove="" disabled={busy} onClick={onConfirm}>
            {t('eraseConfirm')}
          </Button>
          <Button data-privacy-keep="" disabled={busy} onClick={onCancel}>
            {t('eraseKeep')}
          </Button>
        </div>
        {busy && <p role="status">{t('eraseBusy')}</p>}
      </div>
    </div>
  )
}
