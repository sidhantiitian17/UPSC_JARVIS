import { copyFileSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from 'fs'
import { basename, join, resolve } from 'path'
import type { LookPictures } from '@jarvis/shared/src/ipc-ext/look'

/** The emblem and the academy's photos are the owner's own files, never committed. A package the owner
 * builds for himself may carry them beside the app (the look-stage folder); picked files still win. */
const NAMES = ['emblem', 'kaanch', 'graphite'] as const
const MAX_BYTES = 3 * 1024 * 1024
const KINDS: [extension: string, type: string, is: (file: Buffer) => boolean][] = [
  ['svg', 'image/svg+xml', (file) => /^\s*<(\?xml|svg)\b/.test(file.toString('utf8', 0, 200))],
  ['png', 'image/png', (file) => file.toString('latin1', 1, 4) === 'PNG'],
  ['jpg', 'image/jpeg', (file) => file[0] === 0xff && file[1] === 0xd8],
  ['webp', 'image/webp', (file) => file.toString('latin1', 8, 12) === 'WEBP']
]

type Kind = (typeof KINDS)[number]

function open(path: string, kinds: Kind[]): { file: Buffer; kind: Kind } | undefined {
  try {
    const info = lstatSync(path)
    if (!info.isFile() || info.size > MAX_BYTES) return undefined
    const file = readFileSync(path)
    const kind = kinds.find(([, , is]) => is(file))
    return kind && { file, kind }
  } catch {
    return undefined // Not there, or not readable: the look is complete without it.
  }
}

function read(folder: string, name: string): string | undefined {
  for (const kind of KINDS) {
    const found = open(join(folder, `${name}.${kind[0]}`), [kind])
    if (found) return `data:${kind[1]};base64,${found.file.toString('base64')}`
  }
  return undefined
}

export function readLookPictures(folder: string, bundled?: string): LookPictures {
  return Object.fromEntries(
    NAMES.map((name) => [name, read(folder, name) ?? (bundled && read(bundled, name))]).filter(
      ([, picture]) => picture
    )
  )
}

/**
 * Copies picked files into the folder under the name the looks use. A file belongs to the look its own name
 * begins with, so `kaanch (1).jpg` from a second download counts too. Answers the names it could not use.
 */
export function addLookPictures(folder: string, picked: string[]): string[] {
  const unused: string[] = []
  for (const path of picked) {
    const file = basename(path)
    const name = NAMES.find((name) => file.toLowerCase().startsWith(name))
    const found = name && open(path, KINDS)
    if (!name || !found) {
      unused.push(file)
      continue
    }
    const target = join(folder, `${name}.${found.kind[0]}`)
    if (resolve(path) === resolve(target)) continue
    mkdirSync(folder, { recursive: true })
    copyFileSync(path, `${target}.new`)
    // One file for each look: an older one of another kind would be read first.
    for (const [extension] of KINDS) rmSync(join(folder, `${name}.${extension}`), { force: true })
    renameSync(`${target}.new`, target)
  }
  return unused
}
