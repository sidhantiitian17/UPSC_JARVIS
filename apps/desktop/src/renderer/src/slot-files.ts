import { lazy, type ComponentType } from 'react'
import { SCREENS, type ScreenId } from '@jarvis/shared'

export type SlotLoader = () => Promise<{ default: ComponentType }>
export type SlotPosition = 'top' | 'bottom'
export type Slot = {
  screen: ScreenId
  position: SlotPosition
  order: number
  name: string
  Panel: ComponentType
}

const SLOT_FILE = /([a-z]+)\.(top|bottom)\.(\d+)\.([a-z0-9-]+)\.tsx$/

/** Turns the files of `slots/` into panels. A wrongly named file throws, so tests catch it. */
export function buildSlots(files: Record<string, SlotLoader>): Slot[] {
  return Object.entries(files)
    .map(([path, load]) => {
      const file = path.split('/').pop() ?? path
      const match = SLOT_FILE.exec(file)
      if (!match || match.index !== 0 || !SCREENS.includes(match[1] as ScreenId))
        throw new Error(`Slot file ${file} must be named <screen>.<top|bottom>.<order>.<name>.tsx`)
      return {
        screen: match[1] as ScreenId,
        position: match[2] as SlotPosition,
        order: Number(match[3]),
        name: match[4],
        Panel: lazy(load)
      }
    })
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}
