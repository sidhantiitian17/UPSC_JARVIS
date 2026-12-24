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
export async function readPickedMainsOcrPdf(picked: string): Promise<MainsOcrPdfResult> {
  try {
    if (!isAbsolute(picked) || /^(?:\\\\|\/\/)/.test(picked) || !/\.pdf$/i.test(picked))
      return INVALID
    const path = resolve(picked)
    if (!samePath(path, await realpath(path))) return INVALID
    const before = await lstat(path)
    if (!before.isFile() || before.ino === 0 || before.size < 5 || before.size > LIMIT)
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
        !sameVersion(before, await lstat(path)) ||
        !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
      )
        return INVALID
      return { kind: 'selected', pdf_base64: bytes.subarray(0, read).toString('base64') }
    } finally {
      await handle.close()
    }
  } catch {
    return UNAVAILABLE
  }
}
