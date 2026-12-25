import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'

export const TELEGRAM_NUDGES_STORAGE_KEY = 'jarvis.telegram_nudges.v1'

type StoredPrefs = {
  enabled: boolean
  chatId: string | null
  timeIst: string
}

const VALID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const VALID_CHAT_ID = /^-?\d{1,20}$/

function normalizePrefs(raw: unknown): StoredPrefs {
  if (!raw || typeof raw !== 'object') return { enabled: false, chatId: null, timeIst: '08:00' }
  const obj = raw as Record<string, unknown>
  const enabled = obj.enabled === true
  const rawChat = typeof obj.chatId === 'string' ? obj.chatId.trim() : ''
  const chatId = VALID_CHAT_ID.test(rawChat) ? rawChat : null
  const timeIst =
    typeof obj.timeIst === 'string' && VALID_TIME.test(obj.timeIst) ? obj.timeIst : '08:00'
  return { enabled, chatId, timeIst }
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = window.localStorage.getItem(TELEGRAM_NUDGES_STORAGE_KEY)
    return normalizePrefs(raw ? JSON.parse(raw) : undefined)
  } catch {
    return { enabled: false, chatId: null, timeIst: '08:00' }
  }
}

export function TelegramNudgesCard(): React.JSX.Element {
  const initial = loadPrefs()
  const [enabled, setEnabled] = useState(initial.enabled)
  const [chatId, setChatId] = useState(initial.chatId ?? '')
  const [timeIst, setTimeIst] = useState(initial.timeIst)
  const [saved, setSaved] = useState(false)

  const handleSave = (): void => {
    const next = normalizePrefs({ enabled, chatId, timeIst })
    try {
      window.localStorage.setItem(TELEGRAM_NUDGES_STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* ignore storage errors */
    }
    setEnabled(next.enabled)
    setChatId(next.chatId ?? '')
    setTimeIst(next.timeIst)
    setSaved(true)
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
            onChange={(e) => {
              setSaved(false)
              setTimeIst(e.target.value)
            }}
            className="min-h-10 w-32 rounded-lg border border-line bg-app-bg px-3"
          />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={handleSave}>Save Telegram nudges</Button>
        {saved && <span className="text-sm text-muted">Saved.</span>}
      </div>
    </Card>
  )
}
