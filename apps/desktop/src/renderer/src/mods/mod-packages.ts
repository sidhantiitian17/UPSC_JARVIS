import type { components } from '@jarvis/shared'
import { api } from '../api/client'

type Schemas = components['schemas']
/** The service fills every default, so nothing is optional in what it returns. */
export type ModManifest = Required<Omit<Schemas['Manifest'], 'slots'>> & {
  slots: Required<Schemas['Slot']>[]
}
export type InstalledMod = Omit<Schemas['ModView'], 'manifest'> & { manifest: ModManifest | null }
export type ModDraft = Omit<Schemas['ModDraft'], 'manifest'> & { manifest?: ModManifest | null }
export type ModsView = Omit<Schemas['ModsView'], 'mods' | 'drafts'> & {
  mods: InstalledMod[]
  drafts: ModDraft[]
}
export type Capability = ModManifest['capabilities'][number]
export type VisualSlot = ModManifest['slots'][number]['slot']
export type FrameSlot = VisualSlot | 'background'

/** Fired after any change, so running frames follow the new permissions at once. */
export const MODS_CHANGED = 'jarvis:mod-packages-changed'

/** Plain words for the permission prompt. Keep these honest: this is what the owner agrees to. */
export const CAPABILITY_TEXT: Record<Capability, string> = {
  'study.today':
    "Read today's numbers: verified minutes, cards due, and the title and page of your next reading block",
  'study.plan': "Read today's committed plan and yesterday's result",
  'study.progress': 'Read your XP, level and streak',
  'timer.read': 'Read the focus timer (running or paused, and the time left)',
  navigate: 'Open a screen of the app, for example Today or Mains',
  toast: 'Show short plain-text messages, marked with the mod name',
  storage: 'Save its own notes and settings on this computer (up to 64 KB)'
}

const item = (id: string): string => `/mod-packages/${encodeURIComponent(id)}`

export const listMods = (): Promise<ModsView> => api('GET', '/mod-packages')
export const installMod = (body: Schemas['InstallIn']): Promise<ModsView> =>
  api('POST', '/mod-packages/install', body)
export const enableMod = (
  id: string,
  digest: string,
  capabilities: Capability[]
): Promise<ModsView> => api('POST', `${item(id)}/enable`, { digest, capabilities, confirmed: true })
export const disableMod = (id: string): Promise<ModsView> => api('POST', `${item(id)}/disable`)
export const rollbackMod = (id: string): Promise<ModsView> => api('POST', `${item(id)}/rollback`)
export const removeMod = (id: string): Promise<ModsView> => api('DELETE', item(id))
export const setModsSafeMode = (on: boolean): Promise<ModsView> =>
  api('PUT', '/mod-packages/safe-mode', { on })
export const reportModError = (id: string, digest: string, message: string): Promise<null> =>
  api('POST', `${item(id)}/error`, { digest, message })
export const readModStorage = (id: string): Promise<Schemas['StorageOut']> =>
  api('GET', `${item(id)}/storage`)
export const writeModStorage = (
  id: string,
  key: string,
  value: unknown
): Promise<Schemas['StorageOut']> => api('PUT', `${item(id)}/storage`, { key, value })

/** Mods whose code may run now. */
export function runningMods(view: ModsView | null): (InstalledMod & { manifest: ModManifest })[] {
  if (!view || !view.available || view.safe_mode) return []
  return view.mods.filter(
    (mod): mod is InstalledMod & { manifest: ModManifest } =>
      mod.enabled && !mod.damaged && !!mod.manifest?.entry
  )
}

/** One hidden frame answers commands, or runs a mod that has no visible slot. */
export function frameSlots(manifest: ModManifest): FrameSlot[] {
  const visual = manifest.slots.map((slot) => slot.slot)
  return manifest.commands.length || !visual.length ? [...visual, 'background'] : visual
}

export type ModCommand = {
  input: string
  modId: string
  modName: string
  name: string
  title: string
}

/** `/name`, or `/mod-id:name` when two mods use the same name. */
export function modCommands(view: ModsView | null): ModCommand[] {
  const all = runningMods(view).flatMap((mod) =>
    mod.manifest.commands.map((command) => ({
      modId: mod.id,
      modName: mod.manifest.name,
      name: command.name,
      title: command.title
    }))
  )
  return all.map((command) => ({
    ...command,
    input:
      all.filter((other) => other.name === command.name).length > 1
        ? `/${command.modId}:${command.name}`
        : `/${command.name}`
  }))
}

export function parseModCommand(
  text: string,
  commands: ModCommand[]
): { command: ModCommand; args: string } | null {
  const match = /^(\/[a-z0-9:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return null
  const command = commands.find((entry) => entry.input === match[1])
  return command ? { command, args: (match[2] ?? '').trim().slice(0, 500) } : null
}
