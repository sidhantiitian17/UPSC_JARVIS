import { useEffect, useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export function TelegramNudgesCard(): React.JSX.Element {
  const [enabled, setEnabled] = useState(false)
  const [chatId, setChatId] = useState('')
  const [timeIst, setTimeIst] = useState('08:00')
  const [hasToken, setHasToken] = useState(false)
  const [tokenInput, setTokenInput] = useState('')
  const [loaded, setLoaded] = useState(() => !window.jarvis?.ext?.['telegram-nudges'])
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
        if (alive) setError('Could not load Telegram nudge settings.')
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
      setError('Telegram nudges service is unavailable.')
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
      setError('Could not save Telegram nudge settings.')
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
      setError('Could not encrypt bot token (OS safeStorage unavailable).')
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
      setError('Could not clear bot token.')
    }
  }

  return (
    <Card className="space-y-3" aria-label="Telegram phone nudges">
      <div>
        <h2 className="text-lg font-semibold">Phone nudges (Telegram bot)</h2>
        <p className="text-sm text-muted">
          Optional daily plan and quick MCQ nudges. Off by default. Bot tokens are stored only in
          OS-encrypted safeStorage (never in local settings).
        </p>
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
        Enable Telegram nudges
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Telegram chat ID
          <input
            type="text"
            value={chatId}
            disabled={!loaded}
            placeholder="e.g. 123456789"
            onChange={(e) => {
              setSaved(false)
              setChatId(e.target.value)
            }}
            className="min-h-10 w-44 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Daily send time (IST)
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
          Bot token ({hasToken ? 'stored in safeStorage' : 'not set'})
          <input
            type="password"
            value={tokenInput}
            disabled={!loaded}
            placeholder="Paste bot token"
            onChange={(e) => setTokenInput(e.target.value)}
            className="min-h-10 w-56 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
        <Button disabled={!loaded || !tokenInput.trim()} onClick={() => void handleSaveToken()}>
          Save token
        </Button>
        {hasToken && (
          <Button disabled={!loaded} onClick={() => void handleClearToken()}>
            Clear token
          </Button>
        )}
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <div className="flex items-center gap-3">
        <Button disabled={!loaded} onClick={() => void handleSave()}>
          Save Telegram nudges
        </Button>
        {saved && <span className="text-sm text-muted">Saved.</span>}
      </div>
    </Card>
  )
}
