import { constants, type Stats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { MainsOcrPdfResult } from '@jarvis/shared'

const LIMIT = 8 * 1024 * 1024
const UNAVAILABLE = { kind: 'unavailable' } as const
const INVALID = { kind: 'invalid' } as const
const samePath = (a: string, b: string): boolean =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const sameVersion = (a: Stats, b: Stats): boolean =>
  a.ino !== 0 &&
  a.dev === b.dev &&
  a.ino === b.ino &&
  a.size === b.size &&
  a.mtimeMs === b.mtimeMs &&
  a.ctimeMs === b.ctimeMs &&
  a.isFile() &&
  b.isFile()

/** Called only with the owner-native dialog result; never from renderer-supplied path. */
async function readPicked(picked: string, limit: number): Promise<MainsOcrPdfResult> {
  try {
    if (!isAbsolute(picked) || /^(?:\\\\|\/\/)/.test(picked) || !/\.(pdf|png|jpe?g)$/i.test(picked))
      return INVALID
    const path = resolve(picked)
    if (!samePath(path, await realpath(path))) return INVALID
    const before = await lstat(path)
    if (!before.isFile() || before.ino === 0 || before.size < 5 || before.size > limit)
      return INVALID
    const flags =
      constants.O_RDONLY |
      (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const handle = await open(path, flags)
    try {
      if (!sameVersion(before, await handle.stat())) return INVALID
      const bytes = Buffer.alloc(before.size + 1)
      let read = 0
      while (read < bytes.length) {
        const chunk = await handle.read(bytes, read, bytes.length - read, read)
        if (!chunk.bytesRead) break
        read += chunk.bytesRead
      }
      if (
        read !== before.size ||
        !sameVersion(before, await handle.stat()) ||
        !samePath(path, await realpath(path)) ||
        !sameVersion(before, await lstat(path))
      )
        return INVALID
      const base64 = bytes.subarray(0, read).toString('base64')
      if (/\.pdf$/i.test(path) && bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
        return { kind: 'selected', pdf_base64: base64 }
      if (
        /\.png$/i.test(path) &&
        read >= 8 &&
        bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      )
        return { kind: 'photos', images: [{ media_type: 'image/png', base64 }] }
      if (/\.jpe?g$/i.test(path) && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
        return { kind: 'photos', images: [{ media_type: 'image/jpeg', base64 }] }
      return INVALID
    } finally {
      await handle.close()
    }
  } catch {
    return UNAVAILABLE
  }
}

export async function readPickedMainsOcrPdf(picked: string): Promise<MainsOcrPdfResult> {
  return /\.pdf$/i.test(picked) ? readPicked(picked, LIMIT) : INVALID
}

export async function readPickedMainsOcrFiles(picked: string[]): Promise<MainsOcrPdfResult> {
  if (picked.length === 1 && /\.pdf$/i.test(picked[0])) return readPickedMainsOcrPdf(picked[0])
  const unique = new Set(
    picked.map((path) => (process.platform === 'win32' ? path.toLowerCase() : path))
  )
  if (
    picked.length < 1 ||
    picked.length > 3 ||
    unique.size !== picked.length ||
    picked.some((path) => !/\.(png|jpe?g)$/i.test(path))
  )
    return INVALID
  let left = LIMIT
  const images: Extract<MainsOcrPdfResult, { kind: 'photos' }>['images'] = []
  for (const path of picked) {
    const result = await readPicked(path, left)
    if (result.kind !== 'photos') return INVALID
    const image = result.images[0]
    left -= Buffer.byteLength(image.base64, 'base64')
    images.push(image)
  }
  return { kind: 'photos', images }
}
