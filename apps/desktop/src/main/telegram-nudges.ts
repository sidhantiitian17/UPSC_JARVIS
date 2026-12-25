/**
 * Opt-in Telegram phone nudges (M13.8): daily plan summary and quick MCQ quiz polls.
 *
 * Security invariants:
 * - Strictly default off (`enabled: false`).
 * - Bot token is ONLY read/written through the OS-encrypted `safeStorage` secret store
 *   under `telegram_bot_token`; never logged, returned in settings, or included in error strings.
 */

export const TELEGRAM_TOKEN_SECRET = 'telegram_bot_token'
const DEFAULT_API_BASE = 'https://api.telegram.org'
const MAX_MESSAGE_CHARS = 3500
const MIN_POLL_OPTIONS = 2
const MAX_POLL_OPTIONS = 10

export type SecretStoreLike = {
  set: (name: string, value: string) => void
  delete: (name: string) => void
  names: () => string[]
  getAll: () => Record<string, string>
}

export type PlanNudgeBlock = {
  kind: string
  minutes: number
  subject?: string | null
  topic?: string | null
  starts?: string | null
  ends?: string | null
}

export type QuickMcq = {
  question: string
  options: string[]
  correctOptionId: number
  explanation?: string
}

export type TelegramNudgeSettings = {
  enabled: boolean
  chatId: string | null
}

export type TelegramNudgeStatus = TelegramNudgeSettings & {
  hasToken: boolean
}

export type NudgeSendResult =
  | { ok: true }
  | {
      ok: false
      reason:
        | 'disabled'
        | 'offline'
        | 'missing_token'
        | 'missing_chat_id'
        | 'invalid_payload'
        | 'http_error'
        | 'network_error'
      status?: number
    }

const isValidChatId = (value: unknown): value is string =>
  typeof value === 'string' && /^-?\d{1,20}$/.test(value.trim())

/** Fail-closed settings normalization: missing or invalid values always default off. */
export function normalizeTelegramNudgeSettings(raw: unknown): TelegramNudgeSettings {
  if (!raw || typeof raw !== 'object') return { enabled: false, chatId: null }
  const obj = raw as Record<string, unknown>
  const enabled = obj.enabled === true
  const rawChat = obj.chatId
  const chatId = isValidChatId(rawChat) ? rawChat.trim() : null
  return { enabled, chatId }
}

/** Formats a concise daily study plan message within Telegram's message size limit. */
export function formatPlanNudge(blocks: PlanNudgeBlock[], heading = "Today's UPSC Plan"): string {
  const lines = [heading]
  if (blocks.length === 0) {
    lines.push('No blocks scheduled yet.')
    return lines.join('\n')
  }
  for (const b of blocks) {
    const time = b.starts && b.ends ? `${b.starts}-${b.ends} ` : ''
    const label = b.topic || b.subject || b.kind
    lines.push(`• ${time}${label} (${b.minutes}m)`)
  }
  const text = lines.join('\n')
  return text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS - 1)}…` : text
}

function validateMcq(mcq: QuickMcq): boolean {
  if (!mcq || typeof mcq.question !== 'string' || mcq.question.trim().length === 0) return false
  if (!Array.isArray(mcq.options)) return false
  if (mcq.options.length < MIN_POLL_OPTIONS || mcq.options.length > MAX_POLL_OPTIONS) return false
  if (!mcq.options.every((opt) => typeof opt === 'string' && opt.trim().length > 0)) return false
  if (
    !Number.isInteger(mcq.correctOptionId) ||
    mcq.correctOptionId < 0 ||
    mcq.correctOptionId >= mcq.options.length
  ) {
    return false
  }
  return true
}

export function createTelegramNudgeService({
  secretStore,
  fetchImpl = fetch,
  apiBase = DEFAULT_API_BASE,
  initial,
  isOffline = async () => false
}: {
  secretStore: SecretStoreLike
  fetchImpl?: typeof fetch
  apiBase?: string
  initial?: unknown
  /** The app's offline switch (M16.6). A check that fails counts as offline. */
  isOffline?: () => Promise<boolean>
}): {
  getStatus: () => TelegramNudgeStatus
  updateSettings: (next: unknown) => TelegramNudgeStatus
  setToken: (token: string) => void
  clearToken: () => void
  sendPlan: (blocks: PlanNudgeBlock[], heading?: string) => Promise<NudgeSendResult>
  sendQuickMcq: (mcq: QuickMcq) => Promise<NudgeSendResult>
} {
  let settings: TelegramNudgeSettings = normalizeTelegramNudgeSettings(initial)
  const base = apiBase.replace(/\/+$/, '')

  const readToken = (): string | null => {
    const token = secretStore.getAll()[TELEGRAM_TOKEN_SECRET]
    return typeof token === 'string' && token.length > 0 ? token : null
  }

  const getStatus = (): TelegramNudgeStatus => ({
    enabled: settings.enabled,
    chatId: settings.chatId,
    hasToken: secretStore.names().includes(TELEGRAM_TOKEN_SECRET)
  })

  const post = async (method: 'sendMessage' | 'sendPoll', payload: object): Promise<NudgeSendResult> => {
    if (!settings.enabled) return { ok: false, reason: 'disabled' }
    if (!settings.chatId) return { ok: false, reason: 'missing_chat_id' }
    const token = readToken()
    if (!token) return { ok: false, reason: 'missing_token' }
    if (await isOffline().catch(() => true)) return { ok: false, reason: 'offline' }
    try {
      const res = await fetchImpl(`${base}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        body: JSON.stringify({ chat_id: settings.chatId, ...payload })
      })
      if (!res.ok) return { ok: false, reason: 'http_error', status: res.status }
      const body = (await res.json().catch(() => null)) as { ok?: unknown } | null
      if (!body || body.ok !== true) return { ok: false, reason: 'http_error', status: res.status }
      return { ok: true }
    } catch {
      // Deliberately omit error text so the bot token URL can never leak.
      return { ok: false, reason: 'network_error' }
    }
  }

  return {
    getStatus,
    updateSettings(next) {
      settings = normalizeTelegramNudgeSettings(next)
      return getStatus()
    },
    setToken(token) {
      const trimmed = token.trim()
      if (!trimmed) throw new Error('invalid bot token')
      secretStore.set(TELEGRAM_TOKEN_SECRET, trimmed)
    },
    clearToken() {
      secretStore.delete(TELEGRAM_TOKEN_SECRET)
    },
    async sendPlan(blocks, heading) {
      if (!settings.enabled) return { ok: false, reason: 'disabled' }
      return post('sendMessage', { text: formatPlanNudge(blocks, heading) })
    },
    async sendQuickMcq(mcq) {
      if (!settings.enabled) return { ok: false, reason: 'disabled' }
      if (!validateMcq(mcq)) return { ok: false, reason: 'invalid_payload' }
      return post('sendPoll', {
        question: mcq.question.trim().slice(0, 300),
        options: mcq.options.map((o) => o.trim().slice(0, 100)),
        type: 'quiz',
        correct_option_id: mcq.correctOptionId,
        ...(mcq.explanation ? { explanation: mcq.explanation.trim().slice(0, 200) } : {}),
        is_anonymous: true
      })
    }
  }
}

function istParts(now: Date): { day: string; hhmm: string } {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60_000)
  return {
    day: ist.toISOString().slice(0, 10),
    hhmm: ist.toISOString().slice(11, 16)
  }
}

/** Runs at most one scheduled plan nudge per IST day while enabled. */
export function createTelegramNudgeScheduler({
  service,
  loadBlocks,
  timeIst = '08:00',
  getTimeIst = () => timeIst,
  initialLastSentDay = null,
  onSent,
  now = () => new Date(),
  pollMs = 60_000,
  timers = {
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id)
  }
}: {
  service: ReturnType<typeof createTelegramNudgeService>
  loadBlocks: () => Promise<PlanNudgeBlock[]>
  timeIst?: string
  getTimeIst?: () => string
  initialLastSentDay?: string | null
  onSent?: (day: string) => void
  now?: () => Date
  pollMs?: number
  timers?: {
    setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
    clearInterval: (id: ReturnType<typeof setInterval>) => void
  }
}): {
  tick: () => Promise<boolean>
  start: () => void
  stop: () => void
  isRunning: () => boolean
} {
  let lastSentDay: string | null = initialLastSentDay
  let timer: ReturnType<typeof setInterval> | null = null

  const tick = async (): Promise<boolean> => {
    const status = service.getStatus()
    if (!status.enabled) return false
    const { day, hhmm } = istParts(now())
    if (lastSentDay === day || hhmm < getTimeIst()) return false
    const blocks = await loadBlocks()
    const res = await service.sendPlan(blocks)
    if (res.ok) {
      lastSentDay = day
      onSent?.(day)
      return true
    }
    return false
  }

  return {
    tick,
    start() {
      if (timer !== null) return
      timer = timers.setInterval(() => {
        void tick()
      }, pollMs)
    },
    stop() {
      if (timer !== null) {
        timers.clearInterval(timer)
        timer = null
      }
    },
    isRunning: () => timer !== null
  }
}
