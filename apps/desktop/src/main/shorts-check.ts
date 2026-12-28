import { setTimeout as delay } from 'node:timers/promises'
import type { WebContents } from 'electron'
import { clearlyNotShort, lengthScript } from './media-page'

type Length = Parameters<typeof clearlyNotShort>[0]

/** What the page says about the length of this video, or null when it does not say. */
export function readLength(page: WebContents, id: string): Promise<Length | null> {
  return page.executeJavaScriptInIsolatedWorld(1002, [{ code: lengthScript(id) }])
}

const offListeners = new Set<() => Promise<void>>()

/** Every place that shows video registers here, so turning Shorts off reaches all of them. */
export function onShortsOff(listener: () => Promise<void>): void {
  offListeners.add(listener)
}

export async function shortsTurnedOff(): Promise<void> {
  await Promise.all([...offListeners].map((listener) => listener()))
}

/**
 * Whether this video may play. `shortsOn` is asked again on every step, so the newest setting
 * decides. With Shorts off, a video whose length cannot be read counts as a Short.
 */
export async function mayPlay(
  page: WebContents,
  id: string,
  shortsOn: () => boolean,
  open: () => boolean
): Promise<boolean> {
  for (let attempt = 0; attempt < 20 && open(); attempt++) {
    if (shortsOn()) return true
    const length = await readLength(page, id)
    if (length) return clearlyNotShort(length) || shortsOn()
    await delay(200)
  }
  return shortsOn()
}
