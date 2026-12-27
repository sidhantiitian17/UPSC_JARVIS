import { useBrowserCopy } from './i18n/screens/browser-lecture'
import { useEffect, useState } from 'react'

export function ShortsToggle({
  onChange,
  disabled
}: {
  onChange?: () => void
  disabled?: boolean
}): React.JSX.Element | null {
  const t = useBrowserCopy()
  const api = window.jarvis?.ext?.player
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!api) return
    void api
      .shorts()
      .then(setEnabled, () => setFailed(true))
      .finally(() => setBusy(false))
  }, [api])
  if (!api) return null
  async function change(): Promise<void> {
    if (!api) return
    setBusy(true)
    try {
      setEnabled(await api.shorts(!enabled))
      setFailed(false)
      onChange?.()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex items-center gap-3 text-sm">
      <label className="inline-flex min-h-10 items-center gap-2 font-semibold">
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          disabled={busy || disabled}
          onChange={() => void change()}
        />
        YouTube Shorts
      </label>
      <span className="text-muted">
        {failed ? t('shortsUnavailable') : enabled ? t('shortsOn') : t('shortsOff')}
      </span>
    </div>
  )
}
