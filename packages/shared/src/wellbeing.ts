import { PET_MAX_SAY, type PetMessage, type PetMode, type PetReaction } from './pet'

/** Gentle OpenPets wellbeing reminders (M12.10). Always default off; never shaming. */
export const WELLBEING_KINDS = ['water', 'eyes', 'posture', 'stretch'] as const
export type WellbeingKind = (typeof WELLBEING_KINDS)[number]

export const WELLBEING_MIN_INTERVAL_MINUTES = 15
export const WELLBEING_MAX_INTERVAL_MINUTES = 180
export const WELLBEING_DEFAULT_INTERVAL_MINUTES = 45

export type WellbeingSettings = {
  enabled: boolean
  intervalMinutes: number
}

export const DEFAULT_WELLBEING_SETTINGS: Readonly<WellbeingSettings> = {
  enabled: false,
  intervalMinutes: WELLBEING_DEFAULT_INTERVAL_MINUTES
}

const REACTION: PetReaction = 'waving'

const COACH: Record<WellbeingKind, string> = {
  water: 'Thoda paani pi lo — chhota sip focus fresh rakhta hai.',
  eyes: '20-20-20 break: 20 second door dekho, aankhon ko aaram do.',
  posture: 'Kandhe dheele chhodo, peeth seedhi karo — comfortable baitho.',
  stretch: 'Ek minute khade hokar halka stretch kar lo, phir wapas.'
}

const STRICT: Record<WellbeingKind, string> = {
  water: 'Paani break. 1 sip lo.',
  eyes: '20 second door dekho. Eye reset.',
  posture: 'Posture check. Peeth seedhi karo.',
  stretch: '1 minute stretch. Phir resume.'
}

/** Fail-closed settings normalization: invalid or missing values always default off. */
export function normalizeWellbeingSettings(raw: unknown): WellbeingSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_WELLBEING_SETTINGS }
  const obj = raw as Record<string, unknown>
  if (typeof obj.enabled !== 'boolean') return { ...DEFAULT_WELLBEING_SETTINGS }
  const enabled = obj.enabled
  const interval = obj.intervalMinutes
  const intervalMinutes =
    typeof interval === 'number' && Number.isInteger(interval)
      ? Math.max(WELLBEING_MIN_INTERVAL_MINUTES, Math.min(WELLBEING_MAX_INTERVAL_MINUTES, interval))
      : WELLBEING_DEFAULT_INTERVAL_MINUTES
  return { enabled, intervalMinutes }
}

/** Builds a gentle OpenPets wellbeing message. Silent mode animates without speaking. */
export function wellbeingMessage(kind: WellbeingKind, mode: PetMode): PetMessage {
  if (mode === 'silent') return { reaction: REACTION }
  const text = (mode === 'strict' ? STRICT : COACH)[kind]
  return {
    reaction: REACTION,
    say: text.length > PET_MAX_SAY ? text.slice(0, PET_MAX_SAY - 1) + '…' : text
  }
}
