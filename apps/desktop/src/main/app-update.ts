import { createHash, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { resolve, win32 } from 'node:path'
import type { UpdateCheck, UpdatePreparation } from '@jarvis/shared/src/ipc-ext/app-update'
import type { FullCopyResult } from '@jarvis/shared/src/ipc-ext/study-profile'
import { isLocalFilePath } from './study-backup'

const REPO = 'sidhantiitian17/UPSC_JARVIS'
const RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`
const RELEASE_WEB = `https://github.com/${REPO}/releases`
const MAX_METADATA_BYTES = 512 * 1024
const MAX_ARTIFACT_BYTES = 2 * 1024 ** 3
const FRESH_MS = 15 * 60_000
const VERSION = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/
const SHA256 = /^[0-9a-f]{64}$/

type Installer = Readonly<{ size: number; sha256: string }>
export type StableRelease = Readonly<{ version: string; asset: Installer }>
type Lookup =
  | { kind: 'available'; release: StableRelease }
  | { kind: 'current' | 'unavailable' | 'unsupported' }

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function isInstaller(value: Installer): boolean {
  return (
    Number.isSafeInteger(value.size) &&
    value.size > 0 &&
    value.size <= MAX_ARTIFACT_BYTES &&
    SHA256.test(value.sha256)
  )
}

function isNewer(candidate: string, current: string): boolean {
  const installed = current.split('.').map(Number)
  for (const [index, part] of candidate.split('.').map(Number).entries()) {
    if (part !== installed[index]) return part > installed[index]
  }
  return false
}

async function readMetadata(response: Response): Promise<unknown> {
  const limit = Number(response.headers.get('content-length'))
  if (!response.body || limit > MAX_METADATA_BYTES) throw new Error('Metadata unavailable')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      size += result.value.byteLength
      if (size > MAX_METADATA_BYTES) throw new Error('Metadata too large')
      chunks.push(result.value)
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
}

/** The renderer supplies neither the endpoint nor metadata. Never follow redirects or download bytes. */
export async function lookupStableRelease(
  installed: string,
  fetchImpl: typeof fetch = fetch
): Promise<Lookup> {
  if (!VERSION.test(installed)) return { kind: 'unsupported' }
  try {
    const res = await fetchImpl(RELEASE_API, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok || res.redirected || (res.url && res.url !== RELEASE_API))
      return { kind: 'unavailable' }
    const metadata = object(await readMetadata(res))
    const tag = metadata?.tag_name
    const version = typeof tag === 'string' ? tag.replace(/^v/, '') : ''
    if (
      !metadata ||
      metadata.draft !== false ||
      metadata.prerelease !== false ||
      !VERSION.test(version) ||
      metadata.html_url !== `${RELEASE_WEB}/tag/${tag}`
    )
      return { kind: 'unavailable' }
    if (!isNewer(version, installed)) return { kind: 'current' }
    const name = `UPSC-JARVIS-${version}-setup.exe`
    const assets = Array.isArray(metadata.assets) ? metadata.assets.map(object) : []
    const matching = assets.filter((asset) => asset?.name === name)
    const asset = matching.length === 1 ? matching[0] : null
    const digest = asset?.digest
    if (
      !asset ||
      asset.state !== 'uploaded' ||
      typeof digest !== 'string' ||
      !digest.startsWith('sha256:') ||
      typeof asset.size !== 'number' ||
      asset.browser_download_url !== `${RELEASE_WEB}/download/${tag}/${name}`
    )
      return { kind: 'unavailable' }
    const installer = { size: asset.size, sha256: digest.slice('sha256:'.length) }
    return isInstaller(installer)
      ? { kind: 'available', release: { version, asset: installer } }
      : { kind: 'unavailable' }
  } catch {
    return { kind: 'unavailable' }
  }
}

type FileIdentity = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }
function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  )
}

type PathStat = {
  dev: bigint
  ino: bigint
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}
type ReadPathStat = (path: string) => Promise<PathStat>

// A DOS 8.3 alias can expand a component under Windows realpath, including an
// ordinary TEMP path. A short-looking name alone is never proof of equivalence.
function possibleShortName(component: string): boolean {
  const [stem] = component.split('.')
  return (
    stem.length <= 8 &&
    /^[A-Za-z0-9_-]{1,6}~[1-9][0-9]{0,5}(?:\.[A-Za-z0-9_-]{1,3})?$/.test(component)
  )
}

/** Check each Windows path component's native, non-link identity against the resolved spelling. */
export async function canonicalInstallerPath(
  selected: string,
  actual: string,
  platform: NodeJS.Platform,
  readStat: ReadPathStat
): Promise<boolean> {
  if (platform !== 'win32') return resolve(selected) === actual
  if (!isLocalFilePath(selected, '.exe', platform) || !isLocalFilePath(actual, '.exe', platform))
    return false
  const left = win32.resolve(selected).split('\\')
  const right = win32.resolve(actual).split('\\')
  if (left.length !== right.length || left[0].toLowerCase() !== right[0].toLowerCase()) return false
  try {
    for (let index = 1; index < left.length; index += 1) {
      const alias = left[index].toLowerCase() !== right[index].toLowerCase()
      if (alias && !possibleShortName(left[index])) return false
      const supplied = left.slice(0, index + 1).join('\\')
      const resolved = right.slice(0, index + 1).join('\\')
      const [before, target] = await Promise.all([readStat(supplied), readStat(resolved)])
      const final = index === left.length - 1
      if (
        before.isSymbolicLink() ||
        target.isSymbolicLink() ||
        (final
          ? !before.isFile() || !target.isFile()
          : !before.isDirectory() || !target.isDirectory()) ||
        before.dev !== target.dev ||
        before.ino === 0n ||
        before.ino !== target.ino
      )
        return false
    }
    return true
  } catch {
    return false
  }
}

type InstallerEvidence =
  | 'verified'
  | 'invalid_shape'
  | 'canonical_path'
  | 'file_before'
  | 'opened_identity'
  | 'read_incomplete'
  | 'file_changed'
  | 'digest_mismatch'
  | 'file_error'

/** Internal classified result for deterministic diagnostics; never include selected paths or file bytes. */
export async function verifyInstallerEvidence(
  path: string,
  expected: Installer
): Promise<InstallerEvidence> {
  if (!isInstaller(expected) || !isLocalFilePath(path, '.exe')) return 'invalid_shape'
  try {
    const actual = await realpath(path)
    const readStat = (value: string): Promise<PathStat> => lstat(value, { bigint: true })
    if (!(await canonicalInstallerPath(path, actual, process.platform, readStat)))
      return 'canonical_path'
    const before = await lstat(path, { bigint: true })
    if (!before.isFile() || before.size !== BigInt(expected.size)) return 'file_before'
    // POSIX flags prevent a changed path from opening a symlink or blocking on a FIFO.
    const safeFlags = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK
    const file = await open(path, constants.O_RDONLY | safeFlags)
    try {
      const opened = await file.stat({ bigint: true })
      if (!opened.isFile() || !sameFile(before, opened)) return 'opened_identity'
      const digest = createHash('sha256')
      const chunk = Buffer.allocUnsafe(128 * 1024)
      let bytes = 0
      while (bytes < expected.size) {
        const { bytesRead } = await file.read(
          chunk,
          0,
          Math.min(chunk.length, expected.size - bytes),
          null
        )
        if (!bytesRead) return 'read_incomplete'
        bytes += bytesRead
        digest.update(chunk.subarray(0, bytesRead))
      }
      const after = await file.stat({ bigint: true })
      const pathAfter = await lstat(path, { bigint: true })
      const actualAfter = await realpath(path)
      const sameResolved =
        process.platform === 'win32'
          ? actualAfter.toLowerCase() === actual.toLowerCase()
          : actualAfter === actual
      if (
        !sameFile(opened, after) ||
        !sameFile(after, pathAfter) ||
        !pathAfter.isFile() ||
        !sameResolved ||
        !(await canonicalInstallerPath(path, actualAfter, process.platform, readStat))
      )
        return 'file_changed'
      return timingSafeEqual(digest.digest(), Buffer.from(expected.sha256, 'hex'))
        ? 'verified'
        : 'digest_mismatch'
    } finally {
      await file.close()
    }
  } catch {
    return 'file_error'
  }
}

/** Hash an ordinary local file in bounded chunks, refusing symlinks and changes while reading. */
export async function verifyInstaller(path: string, expected: Installer): Promise<boolean> {
  return (await verifyInstallerEvidence(path, expected)) === 'verified'
}

type Dependencies<Owner extends object> = {
  now: () => number
  canUse: (owner: Owner) => boolean
  profileIdentity: () => string | null
  lookup: () => Promise<Lookup>
  pick: (owner: Owner) => Promise<string | null>
  verify: (path: string, expected: Installer) => Promise<boolean>
  backup: (owner: Owner) => Promise<FullCopyResult>
}

/** This flow has no download, installer, relaunch or restore command. The owner takes any next step. */
export function createUpdateFlow<Owner extends object>(
  deps: Dependencies<Owner>
): {
  check: (owner: Owner) => Promise<UpdateCheck>
  prepare: (owner: Owner) => Promise<UpdatePreparation>
} {
  const checked = new WeakMap<Owner, { release: StableRelease; at: number }>()
  let busy = false
  const fresh = (at: number): boolean => {
    const age = deps.now() - at
    return age >= 0 && age < FRESH_MS
  }

  return {
    async check(owner: Owner): Promise<UpdateCheck> {
      if (busy) return { kind: 'busy' }
      checked.delete(owner)
      if (!deps.canUse(owner)) return { kind: 'unsupported' }
      busy = true
      try {
        const at = deps.now()
        const result = await deps.lookup()
        if (result.kind !== 'available') return result
        if (!deps.canUse(owner) || !fresh(at)) return { kind: 'unavailable' }
        checked.set(owner, { release: result.release, at })
        return { kind: 'available', version: result.release.version }
      } catch {
        return { kind: 'unavailable' }
      } finally {
        busy = false
      }
    },
    async prepare(owner: Owner): Promise<UpdatePreparation> {
      if (busy) return { kind: 'busy' }
      const entry = checked.get(owner)
      if (!entry || !fresh(entry.at)) return { kind: 'check_required' }
      if (!deps.canUse(owner)) return { kind: 'cancelled' }
      busy = true
      let saved = false
      try {
        const profile = deps.profileIdentity()
        if (profile === null) return { kind: 'profile_changed' }
        const sameProfile = (): boolean => deps.profileIdentity() === profile
        const path = await deps.pick(owner)
        if (!path || !deps.canUse(owner)) return { kind: 'cancelled' }
        if (!sameProfile()) return { kind: 'profile_changed' }
        if (!fresh(entry.at)) return { kind: 'check_required' }
        if (!(await deps.verify(path, entry.release.asset))) return { kind: 'mismatch' }
        if (!deps.canUse(owner)) return { kind: 'cancelled' }
        if (!sameProfile()) return { kind: 'profile_changed' }
        if (!fresh(entry.at)) return { kind: 'check_required' }
        checked.delete(owner)
        const backup = await deps.backup(owner)
        if (backup.kind === 'cancelled') return { kind: 'cancelled' }
        if (backup.kind === 'busy') return { kind: 'busy' }
        if (backup.kind !== 'saved') return { kind: 'backup_failed' }
        if (backup.left_out !== 0) return { kind: 'incomplete_backup' }
        saved = true
        if (!sameProfile()) return { kind: 'profile_changed_after_backup' }
        if (!fresh(entry.at)) return { kind: 'expired_after_backup' }
        if (!(await deps.verify(path, entry.release.asset))) return { kind: 'changed_after_backup' }
        if (!deps.canUse(owner)) return { kind: 'cancelled' }
        if (!sameProfile()) return { kind: 'profile_changed_after_backup' }
        if (!fresh(entry.at)) return { kind: 'expired_after_backup' }
        return { kind: 'verified_with_backup', version: entry.release.version }
      } catch {
        return { kind: saved ? 'changed_after_backup' : 'backup_failed' }
      } finally {
        busy = false
      }
    }
  }
}
