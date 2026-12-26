// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSecretStore, type SafeStorageLike } from './secret-store'
import {
  TELEGRAM_TOKEN_SECRET,
  createTelegramNudgeScheduler,
  createTelegramNudgeService,
  formatPlanNudge,
  normalizeTelegramNudgeSettings
} from './telegram-nudges'

const FAKE_TOKEN = '123456:TEST-FAKE-TOKEN'

function fakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf-8'),
    decryptString: (buf) => {
      const s = buf.toString('utf-8')
      if (!s.startsWith('enc:')) throw new Error('bad ciphertext')
      return s.slice(4)
    }
  }
}

async function startFakeTelegram(status = 200, okBody = true): Promise<{
  url: string
  requests: { path: string; body: Record<string, unknown> }[]
  close: () => Promise<void>
}> {
  const requests: { path: string; body: Record<string, unknown> }[] = []
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      requests.push({
        path: req.url ?? '',
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      })
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: okBody }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const dirs: string[] = []
function tempStore(available = true): { dir: string; store: ReturnType<typeof createSecretStore> } {
  const dir = mkdtempSync(join(tmpdir(), 'jarvis-tg-'))
  dirs.push(dir)
  return { dir, store: createSecretStore({ dir, safeStorage: fakeSafeStorage(available) }) }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('telegram phone nudges (M13.8)', () => {
  it('sends nothing while the offline switch is on or cannot be checked (M16.6)', async () => {
    const fake = await startFakeTelegram()
    const { store } = tempStore()
    let answer: () => Promise<boolean> = async () => true
    const service = createTelegramNudgeService({
      secretStore: store,
      apiBase: fake.url,
      initial: { enabled: true, chatId: '12345' },
      isOffline: () => answer()
    })
    service.setToken(FAKE_TOKEN)
    const mcq = { question: 'Q?', options: ['a', 'b'], correctOptionId: 0 }

    expect(await service.sendPlan([])).toEqual({ ok: false, reason: 'offline' })
    expect(await service.sendQuickMcq(mcq)).toEqual({ ok: false, reason: 'offline' })
    answer = async () => {
      throw new Error('sidecar down')
    }
    expect(await service.sendPlan([])).toEqual({ ok: false, reason: 'offline' })
    expect(fake.requests).toEqual([])

    answer = async () => false
    expect(await service.sendPlan([])).toEqual({ ok: true })
    expect(fake.requests).toHaveLength(1)
    await fake.close()
  })

  it('defaults off and fails closed on invalid settings', () => {
    expect(normalizeTelegramNudgeSettings(undefined)).toEqual({ enabled: false, chatId: null })
    expect(normalizeTelegramNudgeSettings({ enabled: 'yes', chatId: 'abc' })).toEqual({
      enabled: false,
      chatId: null
    })
    expect(normalizeTelegramNudgeSettings({ enabled: true, chatId: '-1001234567890' })).toEqual({
      enabled: true,
      chatId: '-1001234567890'
    })
  })

  it('stores token only via safeStorage encryption and refuses when unavailable', () => {
    const unavailable = tempStore(false)
    const svcFail = createTelegramNudgeService({ secretStore: unavailable.store })
    expect(() => svcFail.setToken(FAKE_TOKEN)).toThrow('encryption-unavailable')

    const ok = tempStore(true)
    const svc = createTelegramNudgeService({ secretStore: ok.store })
    svc.setToken(FAKE_TOKEN)
    expect(svc.getStatus()).toEqual({ enabled: false, chatId: null, hasToken: true })
    expect(JSON.stringify(svc.getStatus())).not.toContain(FAKE_TOKEN)
    const rawFile = readFileSync(join(ok.dir, 'secrets.json'), 'utf-8')
    expect(rawFile).toContain(TELEGRAM_TOKEN_SECRET)
    expect(rawFile).not.toContain(FAKE_TOKEN)
  })

  it('does not call Telegram while disabled (default off)', async () => {
    const tg = await startFakeTelegram()
    try {
      const { store } = tempStore(true)
      const svc = createTelegramNudgeService({ secretStore: store, apiBase: tg.url })
      svc.setToken(FAKE_TOKEN)
      expect(await svc.sendPlan([{ kind: 'study', minutes: 50, subject: 'Polity' }])).toEqual({
        ok: false,
        reason: 'disabled'
      })
      expect(
        await svc.sendQuickMcq({
          question: 'Which Article guarantees Equality before law?',
          options: ['Art 12', 'Art 14', 'Art 19', 'Art 21'],
          correctOptionId: 1
        })
      ).toEqual({ ok: false, reason: 'disabled' })
      expect(tg.requests).toHaveLength(0)
    } finally {
      await tg.close()
    }
  })

  it('sends plan summaries and quiz polls to a fake local Telegram server when enabled', async () => {
    const tg = await startFakeTelegram()
    try {
      const { store } = tempStore(true)
      const svc = createTelegramNudgeService({
        secretStore: store,
        apiBase: tg.url,
        initial: { enabled: true, chatId: '123456789' }
      })
      svc.setToken(FAKE_TOKEN)

      const planRes = await svc.sendPlan([
        { kind: 'study', minutes: 50, subject: 'Polity', starts: '09:00', ends: '09:50' }
      ])
      expect(planRes).toEqual({ ok: true })
      expect(tg.requests[0].path).toBe(`/bot${FAKE_TOKEN}/sendMessage`)
      expect(tg.requests[0].body).toMatchObject({
        chat_id: '123456789',
        text: formatPlanNudge([
          { kind: 'study', minutes: 50, subject: 'Polity', starts: '09:00', ends: '09:50' }
        ])
      })

      const mcqRes = await svc.sendQuickMcq({
        question: 'Which Article guarantees Equality before law?',
        options: ['Art 12', 'Art 14', 'Art 19', 'Art 21'],
        correctOptionId: 1,
        explanation: 'Article 14 of the Constitution of India.'
      })
      expect(mcqRes).toEqual({ ok: true })
      expect(tg.requests[1].path).toBe(`/bot${FAKE_TOKEN}/sendPoll`)
      expect(tg.requests[1].body).toMatchObject({
        chat_id: '123456789',
        type: 'quiz',
        correct_option_id: 1
      })

      expect(
        await svc.sendQuickMcq({
          question: 'Bad poll',
          options: ['Only one'],
          correctOptionId: 0
        })
      ).toEqual({ ok: false, reason: 'invalid_payload' })
      expect(tg.requests).toHaveLength(2)
    } finally {
      await tg.close()
    }
  })

  it('reports HTTP errors without leaking the bot token', async () => {
    const tg = await startFakeTelegram(401, false)
    try {
      const { store } = tempStore(true)
      const svc = createTelegramNudgeService({
        secretStore: store,
        apiBase: tg.url,
        initial: { enabled: true, chatId: '123456789' }
      })
      svc.setToken(FAKE_TOKEN)
      const res = await svc.sendPlan([{ kind: 'revision', minutes: 30 }])
      expect(res).toEqual({ ok: false, reason: 'http_error', status: 401 })
      expect(JSON.stringify(res)).not.toContain(FAKE_TOKEN)
    } finally {
      await tg.close()
    }
  })

  it('schedules at most one plan nudge per IST day while enabled', async () => {
    const tg = await startFakeTelegram()
    try {
      const { store } = tempStore(true)
      const svc = createTelegramNudgeService({
        secretStore: store,
        apiBase: tg.url,
        initial: { enabled: false, chatId: '123456789' }
      })
      svc.setToken(FAKE_TOKEN)
      // 2026-12-25 02:29 UTC = 07:59 IST (before 08:00), 02:30 UTC = 08:00 IST.
      let current = new Date('2026-12-25T02:29:00Z')
      const scheduler = createTelegramNudgeScheduler({
        service: svc,
        loadBlocks: async () => [{ kind: 'study', minutes: 50, subject: 'Polity' }],
        timeIst: '08:00',
        now: () => current
      })

      expect(await scheduler.tick()).toBe(false)
      svc.updateSettings({ enabled: true, chatId: '123456789' })
      expect(await scheduler.tick()).toBe(false) // 07:59 IST

      current = new Date('2026-12-25T02:30:00Z') // 08:00 IST
      expect(await scheduler.tick()).toBe(true)
      expect(await scheduler.tick()).toBe(false) // already sent today
      expect(tg.requests).toHaveLength(1)

      current = new Date('2026-12-26T02:30:00Z') // next IST day 08:00
      expect(await scheduler.tick()).toBe(true)
      expect(tg.requests).toHaveLength(2)
    } finally {
      await tg.close()
    }
  })

  it('persists non-secret prefs and lastSentDay across restart while keeping bot token encrypted only', async () => {
    const { createTelegramNudgeStore } = await import('./telegram-nudges-store')
    const tg = await startFakeTelegram()
    try {
      const { dir, store: secrets1 } = tempStore(true)
      const prefs1 = createTelegramNudgeStore(dir)
      prefs1.save({ enabled: true, chatId: '123456789', timeIst: '07:30' })
      createTelegramNudgeService({ secretStore: secrets1, apiBase: tg.url }).setToken(FAKE_TOKEN)

      const prefsRaw = readFileSync(join(dir, 'telegram-nudges.json'), 'utf-8')
      expect(prefsRaw).not.toContain(FAKE_TOKEN)

      // Simulate restart with fresh store/service/scheduler instances.
      const secrets2 = createSecretStore({ dir, safeStorage: fakeSafeStorage(true) })
      const store2 = createTelegramNudgeStore(dir)
      let loaded2 = store2.load()
      expect(loaded2).toEqual({
        enabled: true,
        chatId: '123456789',
        timeIst: '07:30',
        lastSentDay: null
      })
      const svc2 = createTelegramNudgeService({
        secretStore: secrets2,
        apiBase: tg.url,
        initial: loaded2
      })
      const sched2 = createTelegramNudgeScheduler({
        service: svc2,
        loadBlocks: async () => [{ kind: 'study', minutes: 45, subject: 'Economy' }],
        getTimeIst: () => loaded2.timeIst,
        initialLastSentDay: loaded2.lastSentDay,
        onSent: (day) => {
          loaded2 = store2.save({ ...loaded2, lastSentDay: day })
        },
        now: () => new Date('2026-12-25T02:00:00Z') // 07:30 IST
      })
      expect(await sched2.tick()).toBe(true)
      expect(tg.requests).toHaveLength(1)
      expect(store2.load().lastSentDay).toBe('2026-12-25')

      // Simulate a second restart on the same IST day: must NOT double-send.
      const secrets3 = createSecretStore({ dir, safeStorage: fakeSafeStorage(true) })
      const store3 = createTelegramNudgeStore(dir)
      const loaded3 = store3.load()
      const svc3 = createTelegramNudgeService({
        secretStore: secrets3,
        apiBase: tg.url,
        initial: loaded3
      })
      let current = new Date('2026-12-25T03:00:00Z') // 08:30 IST same day
      const sched3 = createTelegramNudgeScheduler({
        service: svc3,
        loadBlocks: async () => [{ kind: 'study', minutes: 45, subject: 'Economy' }],
        getTimeIst: () => loaded3.timeIst,
        initialLastSentDay: loaded3.lastSentDay,
        onSent: (day) => {
          store3.save({ ...loaded3, lastSentDay: day })
        },
        now: () => current
      })
      expect(await sched3.tick()).toBe(false)
      expect(tg.requests).toHaveLength(1)

      // Next IST day should send again.
      current = new Date('2026-12-26T02:00:00Z') // 07:30 IST next day
      expect(await sched3.tick()).toBe(true)
      expect(tg.requests).toHaveLength(2)
      expect(store3.load().lastSentDay).toBe('2026-12-26')
    } finally {
      await tg.close()
    }
  })

  it('applies updated timeIst immediately without restarting the scheduler', async () => {
    const tg = await startFakeTelegram()
    try {
      const { store } = tempStore(true)
      const svc = createTelegramNudgeService({
        secretStore: store,
        apiBase: tg.url,
        initial: { enabled: true, chatId: '123456789' }
      })
      svc.setToken(FAKE_TOKEN)

      let timeIst = '09:00'
      const current = new Date('2026-12-25T02:30:00Z') // 08:00 IST
      const scheduler = createTelegramNudgeScheduler({
        service: svc,
        loadBlocks: async () => [{ kind: 'study', minutes: 50, subject: 'History' }],
        getTimeIst: () => timeIst,
        now: () => current
      })

      expect(await scheduler.tick()).toBe(false) // before 09:00 IST
      timeIst = '08:00'
      expect(await scheduler.tick()).toBe(true) // takes effect immediately
      expect(tg.requests).toHaveLength(1)
    } finally {
      await tg.close()
    }
  })
})
