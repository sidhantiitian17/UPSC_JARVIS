import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import type { LocalDocumentInboxResult } from '@jarvis/shared'

const ENTRY_LIMIT = 128
const DOCUMENT_LIMIT = 24
const PDF_LIMIT = 16 * 1024 * 1024
const READ_LIMIT = 64 * 1024 * 1024
const PDF_HEADER = Buffer.from('%PDF-')
const UNAVAILABLE = { status: 'unavailable' } as const
type Fingerprints = Map<string, { stat: Stats; digest: string | null }>

const sameFile = (a: Stats, b: Stats): boolean => a.ino !== 0 && a.dev === b.dev && a.ino === b.ino
const sameVersion = (a: Stats, b: Stats): boolean =>
  sameFile(a, b) && a.size === b.size && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs
const samePath = (a: string, b: string): boolean =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

function eligibleName(name: string): boolean {
  // Refuse control/direction marks, separators, drive syntax and names with ambiguous whitespace.
  return (
    name.length <= 180 &&
    name.trim() === name &&
    !/[\\/:\p{Cc}\p{Cf}]/u.test(name) &&
    /\.pdf$/i.test(name)
  )
}

const CANCELLED = { status: 'cancelled' } as const

async function chosenDirectory(picked: string): Promise<{ path: string; root: Stats } | null> {
  const path = resolve(picked)
  // Refuse roots, UNC paths and directories reached through a link.
  if (
    path === parse(path).root ||
    path.startsWith('\\\\') ||
    !samePath(path, await realpath(path))
  ) {
    return null
  }
  const root = await lstat(path)
  if (!root.isDirectory() || root.isSymbolicLink() || root.ino === 0) return null
  return { path, root }
}

export async function previewLocalDocumentInbox(
  picked: string,
  expectedRoot?: Stats,
  active: () => boolean = () => true,
  prior: Readonly<Fingerprints> = new Map(),
  current: Fingerprints = new Map(),
  openLocalFile: typeof open = open
): Promise<LocalDocumentInboxResult> {
  try {
    if (!active()) return CANCELLED
    const chosen = await chosenDirectory(picked)
    if (!active()) return CANCELLED
    if (!chosen || (expectedRoot && !sameFile(expectedRoot, chosen.root))) return UNAVAILABLE
    const { path, root } = chosen
    const sameRoot = async (): Promise<boolean> =>
      sameFile(root, await lstat(path)) && samePath(path, await realpath(path))

    const documents: { name: string; bytes: number }[] = []
    const seen = new Set<string>()
    let entries = 0
    let plannedReadBytes = 0
    let duplicateCount = 0
    let limited = false
    const addDocument = (name: string, bytes: number, digest: string | null): void => {
      if (!digest) return
      if (seen.has(digest)) {
        duplicateCount++
        return
      }
      seen.add(digest)
      documents.push({ name, bytes })
    }
    for await (const entry of await opendir(path)) {
      if (!active()) return CANCELLED
      if (++entries > ENTRY_LIMIT || documents.length >= DOCUMENT_LIMIT) {
        limited = true
        break
      }
      if (!entry.isFile() || !eligibleName(entry.name)) continue
      if (!(await sameRoot())) return UNAVAILABLE
      const filePath = join(path, entry.name)
      try {
        const before = await lstat(filePath)
        if (!before.isFile() || before.nlink !== 1 || before.size < PDF_HEADER.length) continue
        if (!samePath(filePath, await realpath(filePath))) continue
        const cached = prior.get(entry.name)
        if (cached && sameVersion(before, cached.stat)) {
          current.set(entry.name, cached)
          addDocument(entry.name, before.size, cached.digest)
          continue
        }
        if (before.size > PDF_LIMIT || plannedReadBytes + before.size > READ_LIMIT) {
          limited = true
          continue
        }
        if (!active()) return CANCELLED
        const file = await openLocalFile(
          filePath,
          constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
        )
        try {
          if (!active()) return CANCELLED
          if (!sameVersion(before, await file.stat()) || !(await sameRoot())) continue
          if (!samePath(filePath, await realpath(filePath))) continue
          plannedReadBytes += before.size
          const bytes = Buffer.alloc(Math.min(before.size, 64 * 1024))
          const hash = createHash('sha256')
          let offset = 0
          while (offset < before.size) {
            if (!active()) return CANCELLED
            const length = Math.min(bytes.length, before.size - offset)
            const result = await file.read(bytes, 0, length, offset)
            if (!result.bytesRead) break
            if (
              offset === 0 &&
              result.bytesRead >= PDF_HEADER.length &&
              !bytes.subarray(0, PDF_HEADER.length).equals(PDF_HEADER)
            ) {
              if (sameVersion(before, await file.stat())) {
                current.set(entry.name, { stat: before, digest: null })
              }
              break
            }
            offset += result.bytesRead
            hash.update(bytes.subarray(0, result.bytesRead))
          }
          if (offset !== before.size || !sameVersion(before, await file.stat())) continue
          const digest = hash.digest('hex')
          current.set(entry.name, { stat: before, digest })
          addDocument(entry.name, before.size, digest)
        } finally {
          await file.close()
        }
      } catch {
        // The selected folder may be changing or include inaccessible files. Never return paths.
      }
    }
    if (!(await sameRoot())) return UNAVAILABLE
    if (!active()) return CANCELLED
    documents.sort((a, b) => a.name.localeCompare(b.name))
    return { status: 'ok', documents, duplicateCount, limited }
  } catch {
    return UNAVAILABLE
  }
}

/** The main process owns the selected folder identity; no path is accepted over the IPC bridge. */
interface LocalDocumentInboxSession {
  start(
    choose: () => Promise<string | null>,
    isForeground?: () => boolean
  ): Promise<LocalDocumentInboxResult>
  refresh(isForeground?: () => boolean): Promise<LocalDocumentInboxResult>
  stop(): void
}

export function createLocalDocumentInboxSession(
  openLocalFile: typeof open = open
): LocalDocumentInboxSession {
  type Selected = NonNullable<Awaited<ReturnType<typeof chosenDirectory>>>
  let selected: Selected | null = null
  let generation = 0
  let scanning = false
  let cache: Fingerprints = new Map()

  const scan = async (isForeground: () => boolean): Promise<LocalDocumentInboxResult> => {
    if (scanning || !isForeground()) return { status: 'busy' }
    if (!selected) return CANCELLED
    const started = generation
    const { path, root } = selected
    scanning = true
    try {
      const current = (): boolean => generation === started
      const updated: Fingerprints = new Map()
      const result = await previewLocalDocumentInbox(
        path,
        root,
        () => current() && isForeground(),
        cache,
        updated,
        openLocalFile
      )
      if (!current()) return CANCELLED
      if (!isForeground()) return { status: 'busy' }
      if (result.status === 'ok') cache = updated
      if (result.status === 'unavailable') {
        selected = null
        cache.clear()
      }
      return result
    } finally {
      scanning = false
    }
  }

  return {
    async start(
      choose: () => Promise<string | null>,
      isForeground: () => boolean = () => true
    ): Promise<LocalDocumentInboxResult> {
      if (scanning) return { status: 'busy' }
      const started = ++generation
      selected = null
      cache.clear()
      try {
        const picked = await choose()
        if (generation !== started || !picked) return CANCELLED
        const directory = await chosenDirectory(picked)
        if (generation !== started) return CANCELLED
        if (!directory) return UNAVAILABLE
        selected = directory
        return await scan(isForeground)
      } catch {
        return generation === started ? UNAVAILABLE : CANCELLED
      }
    },
    refresh(isForeground: () => boolean = () => true): Promise<LocalDocumentInboxResult> {
      return scan(isForeground)
    },
    stop(): void {
      generation++
      selected = null
      cache.clear()
    }
  }
}

export function isLocalDocumentInboxMainFrame(
  frame: object | null | undefined,
  mainFrame: object | null | undefined
): boolean {
  return frame != null && frame === mainFrame
}
