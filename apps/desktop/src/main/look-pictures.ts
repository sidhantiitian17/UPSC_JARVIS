import { lstatSync, readFileSync } from 'fs'
import { join } from 'path'
import type { LookPictures } from '@jarvis/shared/src/ipc-ext/look'

/** The emblem and the academy's photos are the owner's own files. They are never part of the app. */
const NAMES = ['emblem', 'kaanch', 'graphite'] as const
const MAX_BYTES = 3 * 1024 * 1024
const KINDS: [extension: string, type: string, is: (file: Buffer) => boolean][] = [
  ['svg', 'image/svg+xml', (file) => /^\s*<(\?xml|svg)\b/.test(file.toString('utf8', 0, 200))],
  ['png', 'image/png', (file) => file.toString('latin1', 1, 4) === 'PNG'],
  ['jpg', 'image/jpeg', (file) => file[0] === 0xff && file[1] === 0xd8],
  ['webp', 'image/webp', (file) => file.toString('latin1', 8, 12) === 'WEBP']
]

function read(folder: string, name: string): string | undefined {
  for (const [extension, type, is] of KINDS) {
    try {
      const path = join(folder, `${name}.${extension}`)
      const info = lstatSync(path)
      if (!info.isFile() || info.size > MAX_BYTES) continue
      const file = readFileSync(path)
      if (is(file)) return `data:${type};base64,${file.toString('base64')}`
    } catch {
      // Not there, or not readable: the look is complete without it.
    }
  }
  return undefined
}

export function readLookPictures(folder: string): LookPictures {
  return Object.fromEntries(
    NAMES.map((name) => [name, read(folder, name)]).filter(([, picture]) => picture)
  )
}
