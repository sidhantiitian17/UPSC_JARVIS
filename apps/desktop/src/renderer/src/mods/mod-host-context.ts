import { createContext, useContext } from 'react'
import type { ModBridge } from './mod-bridge'
import type { FrameSlot, InstalledMod, ModCommand, ModManifest, ModsView } from './mod-packages'

export type RunningMod = InstalledMod & { manifest: ModManifest }
export type LiveFrame = { modId: string; slot: FrameSlot; bridge: ModBridge }

export type ModHost = {
  view: ModsView | null
  loadError: string | null
  mods: RunningMod[]
  commands: ModCommand[]
  /** Frames that were taken down, by frameKey(). */
  failures: Record<string, string>
  refresh: () => Promise<void>
  /** Runs one change and shows its result everywhere at once. Rejects with the API error. */
  change: (action: Promise<ModsView>) => Promise<ModsView>
  restart: (modId: string) => void
  /** Returns a problem to show, or null when the mod received the command. */
  runCommand: (command: ModCommand, args: string) => string | null
  openCommands: () => void
  connect: (mod: RunningMod, slot: FrameSlot, frame: HTMLIFrameElement) => () => void
}

const none = async (): Promise<never> => {
  throw new Error('Mods are not available here.')
}

export const ModHostContext = createContext<ModHost>({
  view: null,
  loadError: null,
  mods: [],
  commands: [],
  failures: {},
  refresh: async () => undefined,
  change: none,
  restart: () => undefined,
  runCommand: () => 'Mods are not available here.',
  openCommands: () => undefined,
  connect: () => () => undefined
})
export const useModHost = (): ModHost => useContext(ModHostContext)

/** Changes with the code or the permissions, so either change starts a fresh frame. */
export const frameKey = (mod: InstalledMod, slot: FrameSlot): string =>
  [mod.id, slot, mod.digest, mod.granted.join('+')].join('|')
