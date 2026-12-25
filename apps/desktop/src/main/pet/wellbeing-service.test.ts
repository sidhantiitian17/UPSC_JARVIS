// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  PET_MAX_SAY,
  PET_MODES,
  PET_REACTIONS,
  SHAME_WORDS,
  WELLBEING_DEFAULT_INTERVAL_MINUTES,
  WELLBEING_KINDS,
  WELLBEING_MAX_INTERVAL_MINUTES,
  WELLBEING_MIN_INTERVAL_MINUTES,
  normalizeWellbeingSettings,
  wellbeingMessage
} from '@jarvis/shared'
import type { PetTransport } from './pet-service'
import { createWellbeingService } from './wellbeing-service'

function fakeTransport(over: Partial<PetTransport> = {}): PetTransport & {
  calls: { say: string[]; react: string[] }
} {
  const calls = { say: [] as string[], react: [] as string[] }
  return {
    calls,
    react: over.react ?? (async (r) => void calls.react.push(r)),
    say: over.say ?? (async (t) => void calls.say.push(t)),
    status: over.status ?? (async () => ({ available: true }))
  }
}

describe('wellbeing rules (M12.10)', () => {
  it('defaults off and fails closed on invalid settings', () => {
    expect(normalizeWellbeingSettings(undefined)).toEqual({
      enabled: false,
      intervalMinutes: WELLBEING_DEFAULT_INTERVAL_MINUTES
    })
    expect(normalizeWellbeingSettings({ enabled: 'yes', intervalMinutes: 5 })).toEqual({
      enabled: false,
      intervalMinutes: WELLBEING_DEFAULT_INTERVAL_MINUTES
    })
    expect(normalizeWellbeingSettings({ enabled: true, intervalMinutes: 1 })).toEqual({
      enabled: true,
      intervalMinutes: WELLBEING_MIN_INTERVAL_MINUTES
    })
    expect(normalizeWellbeingSettings({ enabled: true, intervalMinutes: 999 })).toEqual({
      enabled: true,
      intervalMinutes: WELLBEING_MAX_INTERVAL_MINUTES
    })
  })

  it('uses allowed OpenPets reactions, stays under 140 chars, and never uses shame words', () => {
    for (const kind of WELLBEING_KINDS) {
      for (const mode of PET_MODES) {
        const msg = wellbeingMessage(kind, mode)
        expect(PET_REACTIONS).toContain(msg.reaction)
        if (mode === 'silent') {
          expect(msg.say).toBeUndefined()
          continue
        }
        expect(msg.say).toBeTruthy()
        expect(msg.say!.length).toBeLessThanOrEqual(PET_MAX_SAY)
        const lower = msg.say!.toLowerCase()
        for (const bad of SHAME_WORDS) expect(lower).not.toContain(bad)
      }
    }
  })
})

describe('wellbeing service (M12.10)', () => {
  it('is strictly off by default and never calls OpenPets until enabled', async () => {
    const transport = fakeTransport()
    const svc = createWellbeingService({ transport })
    expect(svc.getSettings().enabled).toBe(false)
    expect(await svc.tick()).toBe(false)
    expect(await svc.trigger('water')).toBe(false)
    expect(transport.calls.react).toEqual([])
    expect(transport.calls.say).toEqual([])
  })

  it('rotates reminders after the configured interval and stops when disabled', async () => {
    const transport = fakeTransport()
    let now = 1_000_000
    const svc = createWellbeingService({
      transport,
      now: () => now,
      initial: { enabled: true, intervalMinutes: 30 }
    })
    expect(await svc.tick()).toBe(true)
    expect(transport.calls.say[0]).toMatch(/paani/i)

    now += 10 * 60_000
    expect(await svc.tick()).toBe(false)
    expect(transport.calls.say).toHaveLength(1)

    now += 20 * 60_000
    expect(await svc.tick()).toBe(true)
    expect(transport.calls.say[1]).toMatch(/20 second/i)

    svc.updateSettings({ enabled: false, intervalMinutes: 30 })
    now += 60 * 60_000
    expect(await svc.tick()).toBe(false)
    expect(transport.calls.say).toHaveLength(2)
  })

  it('respects silent mode and degrades silently when OpenPets is down', async () => {
    const transport = fakeTransport()
    const silent = createWellbeingService({
      transport,
      getMode: () => 'silent',
      initial: { enabled: true, intervalMinutes: 15 }
    })
    expect(await silent.trigger('eyes')).toBe(true)
    expect(transport.calls.react).toEqual(['waving'])
    expect(transport.calls.say).toEqual([])

    const boom = vi.fn(async () => {
      throw new Error('connect ENOENT openpets pipe')
    })
    const down = createWellbeingService({
      transport: fakeTransport({ react: boom, say: boom }),
      initial: { enabled: true, intervalMinutes: 15 }
    })
    await expect(down.tick()).resolves.toBe(false)
  })
})
