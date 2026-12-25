import { posix, win32 } from 'node:path'
import type { MessageBoxOptions, SaveDialogOptions } from 'electron'
import type { BackupExportResult } from '@jarvis/shared'

export const BACKUP_CONFIRM: MessageBoxOptions = {
  type: 'warning',
  title: 'Private study backup',
  message: 'Export a private, unencrypted study ZIP?',
  detail: [
    'The ZIP contains study answers, excerpts, notes and document paths. Sensitive material pasted into study records remains in it. Keep it private.',
    'Original PDFs, vault files, credential files, device consent and transient AI/cache records are not copied.',
    'Choose a new ZIP file in a private local folder, not a shared or synced location.'
  ].join('\n\n'),
  buttons: ['Cancel', 'Choose backup location'],
  defaultId: 0,
  cancelId: 0,
  noLink: true
}

export const BACKUP_SAVE: SaveDialogOptions = {
  title: 'Save private study backup',
  defaultPath: 'jarvis-study-backup.zip',
  filters: [{ name: 'Private study ZIP', extensions: ['zip'] }]
}

type WriteResult = Exclude<BackupExportResult['kind'], 'cancelled' | 'busy' | 'invalid'>
type FlowDeps<Context> = {
  confirm: (context: Context) => Promise<boolean>
  choose: (context: Context) => Promise<string | null>
  write: (path: string) => Promise<WriteResult>
}

/** Check the syntax of an ordinary absolute file path, never UNC or a device/stream path. */
export function isLocalFilePath(
  value: string,
  extension: '.zip' | '.db' | '.tsv' | '.exe',
  platform = process.platform
): boolean {
  if (
    !value ||
    value.length > 4096 ||
    Array.from(value).some((char) => char.charCodeAt(0) < 32) ||
    value.startsWith('//') ||
    value.startsWith('\\')
  ) {
    return false
  }
  const parts = value.split(/[/\\]/)
  if (parts.some((part) => part === '.' || part === '..')) return false
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[/\\]/.test(value) || /[<>:"|?*]/.test(value.slice(2))) return false
    if (
      parts
        .slice(1)
        .some(
          (part) =>
            /^(CON|CONIN\$|CONOUT\$|PRN|AUX|NUL|(?:COM|LPT)[0-9¹²³]) *(?:\.|$)/i.test(part) ||
            /[. ]$/.test(part)
        )
    )
      return false
    return win32.isAbsolute(value) && win32.extname(value).toLowerCase() === extension
  }
  return (
    !value.includes('\\') &&
    posix.isAbsolute(value) &&
    posix.extname(value).toLowerCase() === extension
  )
}

export function isBackupDestination(value: string, platform = process.platform): boolean {
  return isLocalFilePath(value, '.zip', platform)
}

/** Serializes the owner-owned native confirmation, save dialog and subsequent internal write. */
export function createBackupFlow<Context>({ confirm, choose, write }: FlowDeps<Context>) {
  let busy = false
  return async (context: Context): Promise<BackupExportResult> => {
    if (busy) return { kind: 'busy' }
    busy = true
    try {
      if (!(await confirm(context))) return { kind: 'cancelled' }
      const destination = await choose(context)
      if (!destination) return { kind: 'cancelled' }
      if (!isBackupDestination(destination)) return { kind: 'invalid' }
      const result = await write(destination)
      return result === 'saved' ? { kind: 'saved', path: destination } : { kind: result }
    } catch {
      return { kind: 'error' }
    } finally {
      busy = false
    }
  }
}

export type BackupServiceOptions = {
  baseUrl: string
  token: string
  backupToken: string
  fetchImpl: typeof fetch
}

export function backupServiceBase(baseUrl: string): URL {
  const base = new URL(baseUrl)
  if (
    base.protocol !== 'http:' ||
    base.hostname !== '127.0.0.1' ||
    !base.port ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  )
    throw new Error('invalid local backup service')
  return base
}

/** Internal main→sidecar request; never accessible through the general renderer API proxy. */
export function createBackupWriter({
  baseUrl,
  token,
  backupToken,
  fetchImpl
}: BackupServiceOptions) {
  const endpoint = new URL('/privacy/backup', backupServiceBase(baseUrl)).href
  return async (output: string): Promise<WriteResult> => {
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Jarvis-Backup-Token': backupToken
        },
        redirect: 'error',
        body: JSON.stringify({ output })
      })
      if (response.redirected) return 'error'
      if (response.status === 409) return 'exists'
      if (response.status === 503) return 'unavailable'
      if (response.status !== 200) return 'error'
      const receipt: unknown = await response.json()
      return receipt && typeof receipt === 'object' && 'saved' in receipt && receipt.saved === true
        ? 'saved'
        : 'error'
    } catch {
      // A transport failure may occur after publication, so never claim no file exists.
      return 'error'
    }
  }
}
