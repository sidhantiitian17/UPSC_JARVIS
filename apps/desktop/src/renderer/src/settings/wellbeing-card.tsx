import { useEffect, useState } from 'react'
import {
  DEFAULT_WELLBEING_SETTINGS,
  WELLBEING_MAX_INTERVAL_MINUTES,
  WELLBEING_MIN_INTERVAL_MINUTES,
  normalizeWellbeingSettings,
  type WellbeingSettings
} from '@jarvis/shared'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function WellbeingCard(): React.JSX.Element {
  const [settings, setSettings] = useState<WellbeingSettings>({ ...DEFAULT_WELLBEING_SETTINGS })
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const bridge = window.jarvis?.ext?.wellbeing
    if (!bridge) {
      setLoaded(true)
      return
    }
    let alive = true
    bridge
      .get()
      .then((raw) => {
        if (alive) setSettings(normalizeWellbeingSettings(raw))
      })
      .catch(() => {
        if (alive) setError('Could not load wellbeing settings.')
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
      setError('Wellbeing background service is unavailable.')
      return
    }
    try {
      const updated = await bridge.save(clean)
      setSettings(normalizeWellbeingSettings(updated))
      setError(null)
      setSaved(true)
    } catch {
      setSaved(false)
      setError('Could not save wellbeing settings.')
    }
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
          disabled={!loaded}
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
          disabled={!loaded}
          onChange={(e) => {
            setSaved(false)
            setSettings((prev) => ({ ...prev, intervalMinutes: Number(e.target.value) }))
          }}
          className="min-h-10 w-28 rounded-lg border border-line bg-app-bg px-3"
        />
      </label>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="flex items-center gap-3">
        <Button disabled={!loaded} onClick={() => void handleSave()}>
          Save wellbeing
        </Button>
        {saved && <span className="text-sm text-muted">Saved.</span>}
      </div>
    </Card>
  )
}
