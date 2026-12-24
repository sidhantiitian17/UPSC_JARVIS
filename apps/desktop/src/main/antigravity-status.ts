import { execFile } from 'node:child_process'
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import type { AntigravityStatusResult } from '@jarvis/shared'

type StatusDeps = {
  choose: () => Promise<string | null>
  confirm: (path: string) => Promise<boolean>
  inspect: (path: string) => Promise<string | null>
  run: (path: string, args: readonly ['login', '--status']) => Promise<number | null>
}

export function createStatusCheck(deps: StatusDeps): () => Promise<AntigravityStatusResult> {
  let busy = false
  return async () => {
    if (busy) return { kind: 'busy' }
    busy = true
    try {
      const file = await deps.choose()
      if (!file) return { kind: 'cancelled' }
      const identity = await deps.inspect(file)
      if (!identity) return { kind: 'unavailable' }
      if (!(await deps.confirm(file))) return { kind: 'cancelled' }
      if (identity !== (await deps.inspect(file))) return { kind: 'unavailable' }
      const result = await deps.run(file, ['login', '--status'])
      return { kind: result === 0 ? 'signed-in' : result === 1 ? 'signed-out' : 'unavailable' }
    } catch {
      return { kind: 'unavailable' }
    } finally {
      busy = false
    }
  }
}

const STATUS_ENV = new Set([
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SYSTEMROOT',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOMEDRIVE',
  'HOMEPATH'
])

export function statusEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key, value]) => value !== undefined && STATUS_ENV.has(key.toUpperCase())
    )
  )
}

export async function inspectInstalledAgy(file: string): Promise<string | null> {
  if (
    process.platform !== 'win32' ||
    !win32.isAbsolute(file) ||
    !/^[A-Za-z]:[\\/]/.test(file) ||
    win32.basename(file).toLowerCase() !== 'agy.exe'
  )
    return null
  const stat = await lstat(file)
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    (await realpath(file)).toLowerCase() !== win32.resolve(file).toLowerCase()
  )
    return null
  // Recheck after the native prompt. Not a cryptographic proof of authenticity.
  return JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs])
}

export async function runAgyLoginStatus(
  file: string,
  args: readonly ['login', '--status']
): Promise<number | null> {
  const cwd = await mkdtemp(join(tmpdir(), 'jarvis-agy-status-'))
  try {
    // Explicit executable; no shell, no agent prompts, no study context, and no captured output returned.
    return await new Promise((resolve) => {
      const child = execFile(
        file,
        [...args],
        {
          cwd,
          env: statusEnvironment(process.env),
          shell: false,
          windowsHide: true,
          timeout: 10000,
          maxBuffer: 4096
        },
        (error) =>
          resolve(
            error === null
              ? 0
              : !error.killed && !error.signal && typeof error.code === 'number'
                ? error.code
                : null
          )
      )
      child.stdin?.end()
    })
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined)
  }
}
