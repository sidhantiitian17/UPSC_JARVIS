import { useLocale } from '../i18n/locale-context'
import {
  SETTINGS_RESIDUAL_MESSAGES,
  type SettingsResidualKey
} from '../i18n/screens/settings-residual'
import { screenText } from '../i18n/screens/types'
import { useEffect, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function TelegramNudgesCard(): React.JSX.Element {
  const { locale } = useLocale()
  const copy = (key: SettingsResidualKey, vars?: Record<string, string | number>): string =>
    screenText(SETTINGS_RESIDUAL_MESSAGES, locale, key, vars)
  const [enabled, setEnabled] = useState(false)
  const [chatId, setChatId] = useState('')
  const [timeIst, setTimeIst] = useState('08:00')
  const [hasToken, setHasToken] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [loaded, setLoaded] = useState(() => !window.jarvis?.ext?.['telegram-nudges'])
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<SettingsResidualKey | null>(null)

  useEffect(() => {
    const bridge = window.jarvis?.ext?.['telegram-nudges']
    if (!bridge) return
    let alive = true
    bridge
      .status()
      .then((s) => {
        if (!alive) return
        setEnabled(s.enabled)
        setChatId(s.chatId ?? '')
        setTimeIst(s.timeIst)
        setHasToken(s.hasToken)
      })
      .catch(() => {
        if (alive) setError('nudgeLoadError')
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const handleSave = async (): Promise<void> => {
    const bridge = window.jarvis?.ext?.['telegram-nudges']
    if (!bridge) {
      setError('nudgeUnavailable')
      return
    }
    try {
      const updated = await bridge.save({
        enabled,
        chatId: chatId.trim() || null,
        timeIst
      })
      setEnabled(updated.enabled)
      setChatId(updated.chatId ?? '')
      setTimeIst(updated.timeIst)
      setHasToken(updated.hasToken)
      setError(null)
      setSaved(true)
    } catch {
      setSaved(false)
      setError('nudgeSaveError')
    }
  }

  const handleSaveToken = async (): Promise<void> => {
    const bridge = window.jarvis?.ext?.['telegram-nudges']
    if (!bridge || !tokenInput.trim()) return
    try {
      const updated = await bridge.setToken(tokenInput.trim())
      setHasToken(updated.hasToken)
      setTokenInput('')
      setError(null)
    } catch {
      setError('nudgeEncryptError')
    }
  }

  const handleClearToken = async (): Promise<void> => {
    const bridge = window.jarvis?.ext?.['telegram-nudges']
    if (!bridge) return
    try {
      const updated = await bridge.clearToken()
      setHasToken(updated.hasToken)
      setError(null)
    } catch {
      setError('nudgeClearError')
    }
  }

  return (
    <Card className="space-y-3" aria-label={copy('nudgeAria')}>
      <div>
        <h2 className="text-lg font-semibold">{copy('nudgeHeading')}</h2>
        <p className="text-sm text-muted">{copy('nudgeBody')}</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          disabled={!loaded}
          onChange={(e) => {
            setSaved(false)
            setEnabled(e.target.checked)
          }}
        />
        {copy('nudgeEnable')}
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {copy('nudgeChat')}
          <input
            type="text"
            value={chatId}
            disabled={!loaded}
            placeholder={copy('nudgeChatExample')}
            onChange={(e) => {
              setSaved(false)
              setChatId(e.target.value)
            }}
            className="min-h-10 w-44 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {copy('nudgeTime')}
          <input
            type="time"
            value={timeIst}
            disabled={!loaded}
            onChange={(e) => {
              setSaved(false)
              setTimeIst(e.target.value)
            }}
            className="min-h-10 w-32 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm">
          {copy('nudgeToken', { state: copy(hasToken ? 'nudgeTokenStored' : 'nudgeTokenAbsent') })}
          <input
            type="password"
            value={tokenInput}
            disabled={!loaded}
            placeholder={copy('nudgePasteToken')}
            onChange={(e) => setTokenInput(e.target.value)}
            className="min-h-10 w-56 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        <Button disabled={!loaded || !tokenInput.trim()} onClick={() => void handleSaveToken()}>
          {copy('nudgeSaveToken')}
        </Button>
        {hasToken && (
          <Button disabled={!loaded} onClick={() => void handleClearToken()}>
            {copy('nudgeClearToken')}
          </Button>
        )}
      </div>
      {error && <p className="text-sm text-red-500">{copy(error)}</p>}
      <div className="flex items-center gap-3">
        <Button disabled={!loaded} onClick={() => void handleSave()}>
          {copy('nudgeSave')}
        </Button>
        {saved && <span className="text-sm text-muted">{copy('saved')}</span>}
      </div>
    </Card>
  )
}
