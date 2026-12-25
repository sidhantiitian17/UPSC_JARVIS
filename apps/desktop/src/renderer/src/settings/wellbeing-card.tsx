import { useState } from 'react'
import {
  WELLBEING_MAX_INTERVAL_MINUTES,
  WELLBEING_MIN_INTERVAL_MINUTES,
  normalizeWellbeingSettings,
  type WellbeingSettings
} from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export const WELLBEING_STORAGE_KEY = 'jarvis.wellbeing.v1'

export function loadWellbeingSettings(): WellbeingSettings {
  try {
    const raw = window.localStorage.getItem(WELLBEING_STORAGE_KEY)
    return normalizeWellbeingSettings(raw ? JSON.parse(raw) : undefined)
  } catch {
    return normalizeWellbeingSettings(undefined)
  }
}

export function saveWellbeingSettings(next: unknown): WellbeingSettings {
  const clean = normalizeWellbeingSettings(next)
  try {
    window.localStorage.setItem(WELLBEING_STORAGE_KEY, JSON.stringify(clean))
  } catch {
    /* ignore quota/storage errors; state remains safe */
  }
  return clean
}

export function WellbeingCard(): React.JSX.Element {
  const [settings, setSettings] = useState<WellbeingSettings>(() => loadWellbeingSettings())
  const [saved, setSaved] = useState(false)

  const handleSave = (): void => {
    const clean = saveWellbeingSettings(settings)
    setSettings(clean)
    setSaved(true)
  }

  return (
    <Card className="space-y-3" aria-label="Wellbeing reminders">
      <div>
        <h2 className="text-lg font-semibold">Wellbeing reminders (OpenPets)</h2>
        <p className="text-sm text-muted">
          Gentle water, eye, posture, and stretch nudges via OpenPets. Off by default.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => {
            setSaved(false)
            setSettings((prev) => ({ ...prev, enabled: e.target.checked }))
          }}
        />
        Enable wellbeing reminders
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Reminder interval (minutes)
        <input
          type="number"
          min={WELLBEING_MIN_INTERVAL_MINUTES}
          max={WELLBEING_MAX_INTERVAL_MINUTES}
          value={settings.intervalMinutes}
          onChange={(e) => {
            setSaved(false)
            setSettings((prev) => ({ ...prev, intervalMinutes: Number(e.target.value) }))
          }}
          className="min-h-10 w-28 rounded-lg border border-line bg-app-bg px-3"
        />
      </label>
      <div className="flex items-center gap-3">
        <Button onClick={handleSave}>Save wellbeing</Button>
        {saved && <span className="text-sm text-muted">Saved.</span>}
      </div>
    </Card>
  )
}
