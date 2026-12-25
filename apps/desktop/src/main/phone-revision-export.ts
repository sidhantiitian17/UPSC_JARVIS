import { createHash, randomBytes } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { constants } from 'node:fs'
import { copyFile, lstat, link, open, realpath, unlink } from 'node:fs/promises'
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
    'The unencrypted TSV contains selected question and answer text. Keep it private and only move it to your own device if authorized. No original files, scheduling state or media are exported. Choose a new local file, not a shared, remote-mounted or synced folder. JARVIS refuses network drives on Windows but cannot see whether a folder is synced to a cloud; you must check this yourself.',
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
export const PHONE_PACK_CONFIRM: MessageBoxOptions = {
  ...PHONE_EXPORT_CONFIRM,
  title: 'Private Anki deck',
  message: 'Export the exact reviewed private cards as an Anki deck?',
  detail:
    'The unencrypted .apkg file contains selected question and answer text. Keep it private and only move it to your own device. Importing a newer deck updates the same cards. Anki uses its own schedule. Choose a new local file, not a shared or synced folder. JARVIS refuses network drives on Windows but cannot see whether a folder is synced to a cloud; you must check this yourself.',
  buttons: ['Cancel', 'Choose deck location']
}
export const PHONE_PACK_SAVE: SaveDialogOptions = {
  title: 'Save private Anki deck',
  defaultPath: 'jarvis-private-revision.apkg',
  filters: [{ name: 'Anki deck', extensions: ['apkg'] }]
}
type Extension = '.tsv' | '.apkg'
type WriteResult = 'saved' | 'exists' | 'invalid' | 'error'
type FileIdentity = { dev: number; ino: number }
// Windows can report another volume number for an open file than for its path; both are in one folder.
const same = (a: FileIdentity, b: FileIdentity): boolean =>
  a.ino === b.ino && (process.platform === 'win32' || a.dev === b.dev)
const code = (e: unknown): unknown => (e && typeof e === 'object' && 'code' in e ? e.code : null)

/** The same path rules as other exports; those know no `.apkg`, so its name is checked as a `.tsv`. */
const isOutput = (path: string, extension: Extension): boolean =>
  extension === '.tsv'
    ? isLocalFilePath(path, '.tsv')
    : /\.apkg$/i.test(path) && isLocalFilePath(path.slice(0, -'.apkg'.length) + '.tsv', '.tsv')

/**
 * Whether the folder's real path is the chosen one, so no link leads elsewhere. On Windows the real
 * path of a mapped network drive starts with `\\\\server`, so such a drive is refused here too.
 */
export function isSameFolder(real: string, chosen: string, platform = process.platform): boolean {
  if (platform !== 'win32') return real === chosen
  return /^[A-Za-z]:\\/.test(real) && real.toLowerCase() === chosen.toLowerCase()
}

/** Local no-clobber staging. No path is supplied by the renderer or sent to the sidecar. */
export async function writeNewRevisionFile(
  output: string,
  bytes: Buffer,
  extension: Extension = '.tsv',
  publish: typeof link = link
): Promise<WriteResult> {
  if (!isOutput(output, extension) || bytes.length < 1 || bytes.length > MAX_BYTES) return 'invalid'
  const parent = dirname(output)
  const temporary = resolve(parent, '.jarvis-revision-' + randomBytes(16).toString('hex') + '.tmp')
  let identity: FileIdentity | null = null
  let linking = false
  try {
    if (!isSameFolder(await realpath(parent), resolve(parent))) return 'invalid'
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
      !isSameFolder(await realpath(parent), resolve(parent)) ||
      !same(folder, await lstat(parent))
    )
      return 'invalid'
    // An atomic hard link fails if any destination entry exists. USB drives (FAT, exFAT) have no hard
    // links: there an exclusive copy also never replaces a file.
    linking = true
    try {
      await publish(temporary, output)
    } catch (error) {
      if (code(error) === 'EEXIST') return 'exists'
      await copyFile(temporary, output, constants.COPYFILE_EXCL)
    }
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
/** Checks the sidecar's answer against the reviewed export and returns the exact file bytes. */
function receiptBytes(body: unknown, previewDigest: string, extension: Extension): Buffer | null {
  if (!body || typeof body !== 'object') return null
  const receipt = body as Record<string, unknown>
  const content = extension === '.tsv' ? receipt.tsv : receipt.apkg_base64
  if (
    receipt.format !== (extension === '.tsv' ? 'anki-tsv' : 'anki-apkg') ||
    receipt.preview_digest !== previewDigest ||
    !digest(receipt.file_sha256) ||
    !Number.isSafeInteger(receipt.byte_count) ||
    typeof content !== 'string' ||
    content.length > 2 * MAX_BYTES
  )
    return null
  const bytes = Buffer.from(content, extension === '.tsv' ? 'utf8' : 'base64')
  const starts =
    extension === '.tsv'
      ? content.startsWith(
          '#separator:Tab\n#html:false\n#columns:Note ID\tFront\tBack\tDue at export (informational)\tSource label\n'
        )
      : bytes.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004'
  return starts &&
    bytes.length === receipt.byte_count &&
    bytes.length <= MAX_BYTES &&
    createHash('sha256').update(bytes).digest('hex') === receipt.file_sha256
    ? bytes
    : null
}

type Deps<C> = {
  confirm: (context: C) => Promise<boolean>
  choose: (context: C) => Promise<string | null>
  materialize: (body: PhoneRevisionExportRequest & { private_use: true }) => Promise<ApiResponse>
  write: (output: string, bytes: Buffer, extension?: Extension) => Promise<WriteResult>
  extension?: Extension
}
export function createPhoneExportFlow<C>({
  confirm,
  choose,
  materialize,
  write,
  extension = '.tsv'
}: Deps<C>) {
  let busy = false
  return async (context: C, raw: unknown): Promise<PhoneRevisionExportResult> => {
    const request = validatedRequest(raw)
    if (!request) return { kind: 'invalid' }
    if (busy) return { kind: 'busy' }
    busy = true
    try {
      if (!(await confirm(context))) return { kind: 'cancelled' }
      const output = await choose(context)
      if (!output) return { kind: 'cancelled' }
      if (!isOutput(output, extension)) return { kind: 'invalid' }
      const reply = await materialize({ ...request, private_use: true })
      if (reply.status === 409) return { kind: 'stale' }
      if (reply.status === 503) return { kind: 'unavailable' }
      const bytes =
        reply.status === 200 ? receiptBytes(reply.body, request.preview_digest, extension) : null
      if (!bytes) return { kind: 'error' }
      const outcome = await write(output, bytes, extension)
      return outcome === 'saved' ? { kind: 'saved', path: output } : { kind: outcome }
    } catch {
      return { kind: 'error' }
    } finally {
      busy = false
    }
  }
}
