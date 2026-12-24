import { createHash, randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { lstat, link, open, realpath, unlink } from 'node:fs/promises'
import type { MessageBoxOptions, SaveDialogOptions } from 'electron'
import type {
  ApiResponse,
  PhoneRevisionExportRequest,
  PhoneRevisionExportResult
} from '@jarvis/shared'
import { backupServiceBase, isLocalFilePath } from './study-backup'

const MAX_BYTES = 2 * 1024 * 1024
const digest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
export const PHONE_EXPORT_CONFIRM: MessageBoxOptions = {
  type: 'warning',
  title: 'Private phone revision TSV',
  message: 'Export the exact reviewed private cards as plain text?',
  detail:
    'The unencrypted TSV contains selected question and answer text. Keep it private and only move it to your own device if authorized. No original files, scheduling state or media are exported. Choose a new local file, not a shared, remote-mounted or synced folder. On POSIX, JARVIS cannot establish whether a chosen directory is remote-mounted or cloud-synced; you must check this yourself.',
  buttons: ['Cancel', 'Choose TSV location'],
  defaultId: 0,
  cancelId: 0,
  noLink: true
}
export const PHONE_EXPORT_SAVE: SaveDialogOptions = {
  title: 'Save private phone revision TSV',
  defaultPath: 'jarvis-private-revision.tsv',
  filters: [{ name: 'Anki-importable TSV (not APKG)', extensions: ['tsv'] }]
}
type WriteResult = 'saved' | 'exists' | 'invalid' | 'error'
type FileIdentity = { dev: number; ino: number }
const same = (a: FileIdentity, b: FileIdentity): boolean => a.dev === b.dev && a.ino === b.ino
// Windows drive letters can represent remote volumes. No trusted native classifier is available.
const supportedExportPlatform = (): boolean => process.platform !== 'win32'
const code = (e: unknown): unknown => (e && typeof e === 'object' && 'code' in e ? e.code : null)

/** Local no-clobber staging. No path is supplied by the renderer or sent to the sidecar. */
export async function writeNewRevisionFile(output: string, bytes: Buffer): Promise<WriteResult> {
  if (
    !supportedExportPlatform() ||
    !isLocalFilePath(output, '.tsv') ||
    bytes.length < 1 ||
    bytes.length > MAX_BYTES
  )
    return 'invalid'
  const parent = dirname(output)
  const temporary = resolve(parent, '.jarvis-revision-' + randomBytes(16).toString('hex') + '.tmp')
  let identity: FileIdentity | null = null
  let linking = false
  try {
    if ((await realpath(parent)) !== resolve(parent)) return 'invalid'
    const folder = await lstat(parent)
    if (!folder.isDirectory() || folder.isSymbolicLink()) return 'invalid'
    const handle = await open(temporary, 'wx', 0o600)
    try {
      identity = await handle.stat()
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    const staged = await lstat(temporary)
    if (
      !identity ||
      !same(staged, identity) ||
      !staged.isFile() ||
      staged.isSymbolicLink() ||
      (await realpath(parent)) !== resolve(parent) ||
      !same(folder, await lstat(parent))
    )
      return 'invalid'
    // Atomic hard link fails if any destination entry exists. No copy/overwrite fallback.
    linking = true
    await link(temporary, output)
    return 'saved'
  } catch (error) {
    return linking && code(error) === 'EEXIST' ? 'exists' : 'error'
  } finally {
    if (identity) {
      try {
        const present = await lstat(temporary)
        if (same(present, identity) && present.isFile() && !present.isSymbolicLink())
          await unlink(temporary)
      } catch {
        /* Never delete an unrelated replacement or claim cleanup after failure. */
      }
    }
  }
}

function validatedRequest(raw: unknown): PhoneRevisionExportRequest | null {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length !== 2 ||
    !('cards' in raw) ||
    !('preview_digest' in raw) ||
    !digest(raw.preview_digest) ||
    !Array.isArray(raw.cards) ||
    raw.cards.length < 1 ||
    raw.cards.length > 100
  )
    return null
  const cards: PhoneRevisionExportRequest['cards'] = []
  for (const item of raw.cards) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).length !== 2 ||
      !Number.isSafeInteger(item.card_id) ||
      item.card_id <= 0 ||
      !digest(item.revision)
    )
      return null
    cards.push({ card_id: item.card_id, revision: item.revision })
  }
  if (new Set(cards.map((c) => c.card_id)).size !== cards.length) return null
  return { cards, preview_digest: raw.preview_digest }
}
/** Native-only bounded local request, never follow redirects or send a selected path. */
export function createPhoneMaterializer(baseUrl: string, token: string, fetchImpl: typeof fetch) {
  const endpoint = new URL('/review/phone-export/materialize', backupServiceBase(baseUrl)).href
  return async (body: PhoneRevisionExportRequest & { private_use: true }): Promise<ApiResponse> => {
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000)
      })
      if (response.redirected || response.status !== 200) {
        await response.body?.cancel()
        return { status: response.redirected ? 502 : response.status, body: null }
      }
      if (!response.body) return { status: 502, body: null }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          size += next.value.byteLength
          if (size > 4 * MAX_BYTES) {
            await reader.cancel()
            return { status: 502, body: null }
          }
          chunks.push(next.value)
        }
      } finally {
        reader.releaseLock()
      }
      return { status: 200, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
    } catch {
      return { status: 502, body: null }
    }
  }
}
type Deps<C> = {
  confirm: (context: C) => Promise<boolean>
  choose: (context: C) => Promise<string | null>
  materialize: (body: PhoneRevisionExportRequest & { private_use: true }) => Promise<ApiResponse>
  write: (output: string, bytes: Buffer) => Promise<WriteResult>
}
export function createPhoneExportFlow<C>({ confirm, choose, materialize, write }: Deps<C>) {
  let busy = false
  return async (context: C, raw: unknown): Promise<PhoneRevisionExportResult> => {
    const request = validatedRequest(raw)
    if (!request) return { kind: 'invalid' }
    if (!supportedExportPlatform()) return { kind: 'unavailable' }
    if (busy) return { kind: 'busy' }
    busy = true
    try {
      if (!(await confirm(context))) return { kind: 'cancelled' }
      const output = await choose(context)
      if (!output) return { kind: 'cancelled' }
      if (!isLocalFilePath(output, '.tsv')) return { kind: 'invalid' }
      const reply = await materialize({ ...request, private_use: true })
      if (reply.status === 409) return { kind: 'stale' }
      if (reply.status === 503) return { kind: 'unavailable' }
      if (reply.status !== 200 || !reply.body || typeof reply.body !== 'object')
        return { kind: 'error' }
      const receipt = reply.body as {
        format?: unknown
        preview_digest?: unknown
        file_sha256?: unknown
        byte_count?: unknown
        tsv?: unknown
      }
      if (
        receipt.format !== 'anki-tsv' ||
        receipt.preview_digest !== request.preview_digest ||
        !digest(receipt.file_sha256) ||
        !Number.isSafeInteger(receipt.byte_count) ||
        typeof receipt.tsv !== 'string' ||
        receipt.tsv.length > MAX_BYTES
      )
        return { kind: 'error' }
      const bytes = Buffer.from(receipt.tsv, 'utf8')
      if (
        bytes.length !== receipt.byte_count ||
        bytes.length > MAX_BYTES ||
        createHash('sha256').update(bytes).digest('hex') !== receipt.file_sha256 ||
        !receipt.tsv.startsWith(
          '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n'
        )
      )
        return { kind: 'error' }
      const outcome = await write(output, bytes)
      return outcome === 'saved' ? { kind: 'saved', path: output } : { kind: outcome }
    } catch {
      return { kind: 'error' }
    } finally {
      busy = false
    }
  }
}
