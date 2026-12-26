import { app, safeStorage } from 'electron'
import type { TelegramNudgeStatusDto } from '@jarvis/shared/src/ipc-ext/telegram-nudges'
import type { MainExtension } from '../extensions'
import { createSecretStore } from '../secret-store'
import {
  createTelegramNudgeScheduler,
  createTelegramNudgeService,
  type PlanNudgeBlock
} from '../telegram-nudges'
import { createTelegramNudgeStore } from '../telegram-nudges-store'

const register: MainExtension = ({ handle, api }) => {
  const dir = app.getPath('userData')
  const store = createTelegramNudgeStore(dir)
  const secretStore = createSecretStore({ dir, safeStorage })
  let prefs = store.load()

  const service = createTelegramNudgeService({
    secretStore,
    initial: prefs,
    isOffline: async () => {
      const res = await api({ method: 'GET', path: '/study-ai' })
      const body = res.body as { offline?: unknown } | null
      return res.status !== 200 || body?.offline !== false
    }
  })

  const loadBlocks = async (): Promise<PlanNudgeBlock[]> => {
    try {
      const res = await api({ method: 'GET', path: '/planner/status' })
      if (res.status !== 200 || !res.body || typeof res.body !== 'object') return []
      const data = res.body as {
        committed_today?: { blocks?: PlanNudgeBlock[] } | null
      }
      return Array.isArray(data.committed_today?.blocks) ? data.committed_today.blocks : []
    } catch {
      return []
    }
  }

  const scheduler = createTelegramNudgeScheduler({
    service,
    loadBlocks,
    getTimeIst: () => prefs.timeIst,
    initialLastSentDay: prefs.lastSentDay,
    onSent: (day) => {
      prefs = store.save({ ...prefs, lastSentDay: day })
    }
  })

  const statusDto = (): TelegramNudgeStatusDto => {
    const s = service.getStatus()
    return { enabled: s.enabled, chatId: s.chatId, timeIst: prefs.timeIst, hasToken: s.hasToken }
  }

  if (prefs.enabled) scheduler.start()
  app.once('before-quit', () => {
    scheduler.stop()
  })

  handle('status', () => statusDto())
  handle('save', (_window, next) => {
    const nextObj = next && typeof next === 'object' ? (next as Record<string, unknown>) : {}
    prefs = store.save({ ...nextObj, lastSentDay: prefs.lastSentDay })
    service.updateSettings(prefs)
    if (prefs.enabled) scheduler.start()
    else scheduler.stop()
    return statusDto()
  })
  handle('set-token', (_window, token) => {
    if (typeof token !== 'string') throw new Error('invalid bot token')
    service.setToken(token)
    return statusDto()
  })
  handle('clear-token', () => {
    service.clearToken()
    return statusDto()
  })
}

export default register
