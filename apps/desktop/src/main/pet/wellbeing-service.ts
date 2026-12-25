import {
  WELLBEING_KINDS,
  normalizeWellbeingSettings,
  wellbeingMessage,
  type PetMode,
  type WellbeingKind,
  type WellbeingSettings
} from '@jarvis/shared'
import type { PetTransport } from './pet-service'

/** Opt-in wellbeing nudges routed through OpenPets (M12.10). Default off; degrades silently. */
export function createWellbeingService({
  transport,
  getMode = () => 'coach',
  now = Date.now,
  initial
}: {
  transport: PetTransport
  getMode?: () => PetMode
  now?: () => number
  initial?: unknown
}): {
  getSettings: () => WellbeingSettings
  updateSettings: (next: unknown) => WellbeingSettings
  tick: () => Promise<boolean>
  trigger: (kind?: WellbeingKind) => Promise<boolean>
} {
  let settings: WellbeingSettings = normalizeWellbeingSettings(initial)
  let lastSentAt: number | null = null
  let nextIndex = 0

  const send = async (kind: WellbeingKind): Promise<boolean> => {
    const msg = wellbeingMessage(kind, getMode())
    try {
      await transport.react(msg.reaction)
      if (msg.say !== undefined) await transport.say(msg.say)
      return true
    } catch {
      return false // OpenPets not running or rejected the message: fail silently
    }
  }

  return {
    getSettings: () => ({ ...settings }),
    updateSettings(next) {
      settings = normalizeWellbeingSettings(next)
      if (!settings.enabled) lastSentAt = null
      return { ...settings }
    },
    async tick() {
      if (!settings.enabled) return false
      const t = now()
      const intervalMs = settings.intervalMinutes * 60_000
      if (lastSentAt !== null && t - lastSentAt < intervalMs) return false
      const kind = WELLBEING_KINDS[nextIndex % WELLBEING_KINDS.length]
      const ok = await send(kind)
      if (ok) {
        lastSentAt = t
        nextIndex = (nextIndex + 1) % WELLBEING_KINDS.length
      }
      return ok
    },
    async trigger(kind) {
      if (!settings.enabled) return false
      const chosen =
        kind && (WELLBEING_KINDS as readonly string[]).includes(kind)
          ? kind
          : WELLBEING_KINDS[nextIndex % WELLBEING_KINDS.length]
      const ok = await send(chosen)
      if (ok) {
        lastSentAt = now()
        if (!kind) nextIndex = (nextIndex + 1) % WELLBEING_KINDS.length
      }
      return ok
    }
  }
}
