import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import {
  DEFAULT_WELLBEING_SETTINGS,
  WELLBEING_MAX_INTERVAL_MINUTES,
  WELLBEING_MIN_INTERVAL_MINUTES,
  normalizeWellbeingSettings,
  type WellbeingSettings
} from '@jarvis/shared'
import type {} from '@jarvis/shared/src/ipc-ext/wellbeing'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function WellbeingCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [settings, setSettings] = useState<WellbeingSettings>({ ...DEFAULT_WELLBEING_SETTINGS })
  const [loaded, setLoaded] = useState(() => !window.jarvis?.ext?.wellbeing)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<SettingsResidualKey | null>(null)

  useEffect(() => {
    const bridge = window.jarvis?.ext?.wellbeing
    if (!bridge) return
    let alive = true
    bridge
      .get()
      .then((raw) => {
        if (alive) setSettings(normalizeWellbeingSettings(raw))
      })
      .catch(() => {
        if (alive) setError('wellbeingLoadError')
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const handleSave = async (): Promise<void> => {
    const bridge = window.jarvis?.ext?.wellbeing
    const clean = normalizeWellbeingSettings(settings)
    if (!bridge) {
      setError('wellbeingUnavailable')
      return
    }
    try {
      const updated = await bridge.save(clean)
      setSettings(normalizeWellbeingSettings(updated))
      setError(null)
      setSaved(true)
    } catch {
      setSaved(false)
      setError('wellbeingSaveError')
    }
  }

  return (
    <Card className="space-y-3" aria-label={copy('wellbeingAria')}>
      <div>
        <h2 className="text-lg font-semibold">{copy('wellbeingHeading')}</h2>
        <p className="text-sm text-muted">{copy('wellbeingBody')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.enabled}
          disabled={!loaded}
          onChange={(e) => {
            setSaved(false)
            setSettings((prev) => ({ ...prev, enabled: e.target.checked }))
          }}
        />
        {copy('wellbeingEnable')}
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {copy('wellbeingInterval')}
        <input
          type="number"
          min={WELLBEING_MIN_INTERVAL_MINUTES}
          max={WELLBEING_MAX_INTERVAL_MINUTES}
          value={settings.intervalMinutes}
          disabled={!loaded}
          onChange={(e) => {
            setSaved(false)
            setSettings((prev) => ({ ...prev, intervalMinutes: Number(e.target.value) }))
          }}
          className="min-h-10 w-28 rounded-lg border border-line bg-app-bg px-3"
        />
      </label>
      {error && <p className="text-sm text-red-500">{copy(error)}</p>}
      <div className="flex items-center gap-3">
        <Button disabled={!loaded} onClick={() => void handleSave()}>
          {copy('wellbeingSave')}
        </Button>
        {saved && <span className="text-sm text-muted">{copy('saved')}</span>}
      </div>
    </Card>
  )
}
