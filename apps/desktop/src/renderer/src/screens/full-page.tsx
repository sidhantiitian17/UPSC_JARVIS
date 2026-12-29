import { useBrowserCopy } from '../i18n/screens/browser-lecture'
import type { ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { useTimer } from '../timer/timer-context'
import type { FullPage } from './use-full-page'

export function FullScreenButton({ full }: { full: FullPage }): React.JSX.Element {
  const t = useBrowserCopy()
  return (
    <Button disabled={!full.canEnter} onClick={full.enter}>
      {t('fullScreen')}
    </Button>
  )
}

/** The one line that stays above the page: what is open, the study timer and the way back. */
export function FullPageBar({
  label,
  full,
  children
}: {
  label: string
  full: FullPage
  children?: ReactNode
}): React.JSX.Element | null {
  const t = useBrowserCopy()
  const { state, clock } = useTimer()
  if (!full.active) return null
  return (
    <div
      role="region"
      aria-label={t('fullScreen')}
      className="full-page-bar fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface px-4 text-sm"
    >
      <span className="min-w-0 flex-1 truncate text-muted">{label}</span>
      {state.status !== 'idle' && (
        <span className="tabular-nums">
          {state.kind === 'break' ? t('fullBreak') : t('fullFocus')}{' '}
          {state.status === 'expired' ? t('fullOver') : clock}
        </span>
      )}
      {children}
      <Button autoFocus onClick={full.leave}>
        {t('leaveFullScreen')}
      </Button>
    </div>
  )
}
