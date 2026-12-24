import type { MessageBoxOptions, OpenDialogOptions, SaveDialogOptions } from 'electron'
import type { BackupRestoreResult } from '@jarvis/shared'
import { backupServiceBase, isLocalFilePath, type BackupServiceOptions } from './study-backup'

type Preview = {
  format_version: number
  schema_version: number
  bytes: number
  sha256: string
  archive_sha256: string
}
type InspectResult =
  { kind: 'preview'; preview: Preview } | { kind: 'invalid' | 'unavailable' | 'error' }
type RestoreResult = Exclude<BackupRestoreResult['kind'], 'cancelled' | 'busy'>

export const RESTORE_OPEN: OpenDialogOptions = {
  title: 'Select a private study backup',
  properties: ['openFile'],
  filters: [{ name: 'Private study ZIP', extensions: ['zip'] }]
}
export const RESTORE_SAVE: SaveDialogOptions = {
  title: 'Restore to a new study database (outside the active profile)',
  defaultPath: 'jarvis-restored-study.db',
  filters: [{ name: 'SQLite study database', extensions: ['db'] }]
}

export function restoreConfirmation(
  archive: string,
  output: string,
  preview: Preview
): MessageBoxOptions {
  const upgrade = [21, 22, 23, 24, 25, 26].includes(preview.schema_version)
  return {
    type: 'warning',
    title: 'Restore private study database',
    message: upgrade
      ? `Restore schema ${preview.schema_version} and explicitly upgrade the new copy to schema 27?`
      : 'Restore to the selected new database?',
    detail: [
      `Archive: ${archive}\nNew database: ${output}`,
      `Declared backup metadata: format ${preview.format_version}, schema ${preview.schema_version}, ${preview.bytes} bytes.\nDatabase SHA-256: ${preview.sha256}\nArchive SHA-256: ${preview.archive_sha256}`,
      ...(upgrade
        ? [
            preview.schema_version === 21
              ? 'Only an exact schema 21 backup is accepted for this sequential upgrade through schemas 22, 23, 24, 25, 26 and 27. Legacy reviews are preserved, but objective answer evidence, generation exposure and cycle binding start empty. The original ZIP remains unchanged.'
              : preview.schema_version === 22
                ? 'Only an exact schema 22 backup is accepted. Existing objective answer evidence and generation exposure are preserved; cycle bindings start empty. The original ZIP remains unchanged.'
                : preview.schema_version === 23
                  ? 'Only an exact schema 23 backup is accepted. Existing objective answer evidence, generation exposure and cycle bindings are preserved. The original ZIP remains unchanged.'
                  : preview.schema_version === 24
                    ? 'Only an exact schema 24 backup is accepted. Historical current-affairs edition receipts are preserved. The original ZIP remains unchanged.'
                    : preview.schema_version === 25
                      ? 'Only an exact schema 25 backup is accepted. Historical value notes and GS full-paper artifacts are preserved. The original ZIP remains unchanged.'
                      : 'Only an exact schema 26 backup is accepted. Historical value notes and GS and non-GS full-paper artifacts are preserved. The original ZIP remains unchanged.',
            ...(preview.schema_version < 24
              ? [
                  'New current-affairs edition bindings and active ontology authority start empty. No historical review is upgraded into a new approval.'
                ]
              : []),
            ...(preview.schema_version < 25
              ? ['New private Mains value notes and full-paper artifacts start empty.']
              : []),
            ...(preview.schema_version < 26
              ? ['New non-GS timed paper artifacts start empty.']
              : []),
            'New PYQ practice lab history starts empty.'
          ]
        : []),
      'GS and non-GS full-paper drafts and answers may be retained, but live timing is never restored. Recovered papers are not completed exams or scored attempts.',
      'Current-affairs approval receipts may remain historical; active ontology authority and pending edition proposals are not restored.',
      'The snapshot is not yet validated. Full digest, SQLite schema and integrity checks run before publication. A changed or incompatible archive is refused.',
      'The unencrypted database contains private study records, excerpts, answers and paths. Choose a private local folder, not a synced or shared location.',
      'Your active profile will not change. This operation never overwrites a file or switches to the restored database.'
    ].join('\n\n'),
    buttons: ['Cancel', upgrade ? 'Restore and upgrade new database' : 'Restore new database'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

/** One owner modal workflow at a time, shared by native backup and restore. */
export function createBackupDialogLock() {
  let busy = false
  return async <T>(operation: () => Promise<T>): Promise<T | { kind: 'busy' }> => {
    if (busy) return { kind: 'busy' }
    busy = true
    try {
      return await operation()
    } finally {
      busy = false
    }
  }
}

type FlowDeps<Context> = {
  chooseArchive: (context: Context) => Promise<string | null>
  inspect: (archive: string) => Promise<InspectResult>
  chooseOutput: (context: Context) => Promise<string | null>
  confirm: (context: Context, archive: string, output: string, preview: Preview) => Promise<boolean>
  restore: (archive: string, output: string, preview: Preview) => Promise<RestoreResult>
}

export function createRestoreFlow<Context>(deps: FlowDeps<Context>) {
  return async (context: Context): Promise<BackupRestoreResult> => {
    try {
      const archive = await deps.chooseArchive(context)
      if (!archive) return { kind: 'cancelled' }
      if (!isLocalFilePath(archive, '.zip')) return { kind: 'invalid' }
      const inspected = await deps.inspect(archive)
      if (inspected.kind !== 'preview') return { kind: inspected.kind }
      const output = await deps.chooseOutput(context)
      if (!output) return { kind: 'cancelled' }
      if (!isLocalFilePath(output, '.db')) return { kind: 'invalid' }
      if (!(await deps.confirm(context, archive, output, inspected.preview)))
        return { kind: 'cancelled' }
      const result = await deps.restore(archive, output, inspected.preview)
      return result === 'restored' ? { kind: 'restored', path: output } : { kind: result }
    } catch {
      return { kind: 'error' }
    }
  }
}

function isPreview(value: unknown): value is Preview {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<Preview>
  const integer = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0
  const digest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
  return (
    Object.keys(value).length === 5 &&
    p.format_version === 1 &&
    integer(p.schema_version) &&
    integer(p.bytes) &&
    p.bytes <= 512 * 1024 * 1024 &&
    digest(p.sha256) &&
    digest(p.archive_sha256)
  )
}

type RestoreClient = {
  inspect: (archive: string) => Promise<InspectResult>
  restore: (archive: string, output: string, preview: Preview) => Promise<RestoreResult>
}

/** Fixed capability-protected local endpoints; no renderer caller supplies headers or paths. */
export function createRestoreClient({
  baseUrl,
  token,
  backupToken,
  fetchImpl
}: BackupServiceOptions): RestoreClient {
  const base = backupServiceBase(baseUrl)
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Jarvis-Backup-Token': backupToken
  }
  const inspectEndpoint = new URL('/privacy/backup/inspect', base).href
  const restoreEndpoint = new URL('/privacy/backup/restore', base).href
  const request = (endpoint: string, body: object): Promise<Response> =>
    fetchImpl(endpoint, { method: 'POST', headers, redirect: 'error', body: JSON.stringify(body) })
  return {
    async inspect(archive: string): Promise<InspectResult> {
      try {
        const res = await request(inspectEndpoint, { archive })
        if (res.redirected) return { kind: 'error' }
        if (res.status === 422) return { kind: 'invalid' }
        if (res.status === 503) return { kind: 'unavailable' }
        if (res.status !== 200) return { kind: 'error' }
        const preview: unknown = await res.json()
        return isPreview(preview) ? { kind: 'preview', preview } : { kind: 'error' }
      } catch {
        return { kind: 'error' }
      }
    },
    async restore(archive: string, output: string, preview: Preview): Promise<RestoreResult> {
      try {
        const res = await request(restoreEndpoint, {
          archive,
          output,
          preview,
          ...(preview.schema_version === 21 ? { upgrade_schema_21_to_27: true } : {}),
          ...(preview.schema_version === 22 ? { upgrade_schema_22_to_27: true } : {}),
          ...(preview.schema_version === 23 ? { upgrade_schema_23_to_27: true } : {}),
          ...(preview.schema_version === 24 ? { upgrade_schema_24_to_27: true } : {}),
          ...(preview.schema_version === 25 ? { upgrade_schema_25_to_27: true } : {}),
          ...(preview.schema_version === 26 ? { upgrade_schema_26_to_27: true } : {})
        })
        if (res.redirected) return 'error'
        if (res.status === 409) return 'exists'
        if (res.status === 422) return 'invalid'
        if (res.status === 503) return 'unavailable'
        if (res.status !== 200) return 'error'
        const receipt: unknown = await res.json()
        return receipt &&
          typeof receipt === 'object' &&
          'restored' in receipt &&
          receipt.restored === true
          ? 'restored'
          : 'error'
      } catch {
        return 'error' // May have published before transport failure.
      }
    }
  }
}
