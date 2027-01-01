import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { FocusDownload } from '@jarvis/shared'

/** A downloaded file's name, made safe to save: no folders, no control marks, never empty. */
export function sanitizeDownloadName(raw: string, url = ''): string {
  let name = basename(raw.replace(/\\/g, '/'))
  if (!name && url) {
    try {
      name = basename(decodeURIComponent(new URL(url).pathname))
    } catch {
      name = ''
    }
  }
  name = [...name.replace(/[<>:"/\\|?*]/g, '_')]
    .filter((char) => char.charCodeAt(0) >= 32)
    .join('')
    .replace(/^\.+/, '')
    .trim()
  if (!name) name = 'download'
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  const room = Math.max(1, 120 - ext.length)
  return (stem.slice(0, room).trim() || 'download') + ext
}

export function isPdfName(name: string): boolean {
  return /\.pdf$/i.test(name)
}

export function isPdfUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  try {
    return /\.pdf$/i.test(decodeURIComponent(new URL(value).pathname))
  } catch {
    return false
  }
}

/** `paper.pdf`, then `paper (1).pdf`: a download never overwrites a file already there. */
export function uniqueDownloadPath(
  dir: string,
  name: string,
  exists: (path: string) => boolean = existsSync
): string {
  const ext = extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = join(dir, name)
  for (let n = 1; exists(candidate); n++) candidate = join(dir, `${stem} (${n})${ext}`)
  return candidate
}

const states = new Set(['progressing', 'completed', 'cancelled', 'interrupted'])

/**
 * The Downloads list, kept beside the files so it survives a restart.
 * A download still marked progressing after a restart did not finish.
 */
export class DownloadStore {
  private records: FocusDownload[]

  constructor(
    readonly dir: string,
    private indexPath: string
  ) {
    this.records = this.read()
  }

  private read(): FocusDownload[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.indexPath, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed
        .filter(
          (item): item is FocusDownload =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as FocusDownload).id === 'string' &&
            typeof (item as FocusDownload).name === 'string' &&
            typeof (item as FocusDownload).path === 'string' &&
            states.has((item as FocusDownload).state)
        )
        .map((item) =>
          item.state === 'progressing' ? { ...item, state: 'interrupted' as const } : item
        )
    } catch {
      return []
    }
  }

  private save(): void {
    try {
      mkdirSync(this.dir, { recursive: true })
      writeFileSync(this.indexPath, JSON.stringify(this.records, null, 2))
    } catch {
      // The list is a record, not the file itself; a failed write must not
      // break the download it describes.
    }
  }

  list(): FocusDownload[] {
    return this.records.map((record) => ({ ...record }))
  }

  get(id: string): FocusDownload | undefined {
    return this.records.find((record) => record.id === id)
  }

  add(record: FocusDownload): void {
    this.records = [record, ...this.records.filter((item) => item.id !== record.id)].slice(0, 200)
    this.save()
  }

  update(id: string, patch: Partial<FocusDownload>): FocusDownload | undefined {
    const record = this.get(id)
    if (!record) return undefined
    Object.assign(record, patch)
    this.save()
    return record
  }

  clearFinished(): FocusDownload[] {
    this.records = this.records.filter((record) => record.state === 'progressing')
    this.save()
    return this.list()
  }
}
