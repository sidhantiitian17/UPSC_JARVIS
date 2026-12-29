import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { isAbsolute, join } from 'path'
import { accessSync, constants, existsSync, statSync } from 'fs'

export type ChildLike = {
  kill: () => void
  once: (event: 'exit', cb: (code: number | null) => void) => void
  /** the launch itself failed (for example the command does not exist); no 'exit' follows */
  onError?: (cb: (error: Error) => void) => void
  /**
   * The loopback port the sidecar bound itself (it is started with port 0)
   * and announced on stdout, a pipe only this process reads (audit M3).
   */
  announcedPort: Promise<number>
}

export type SidecarDeps = {
  spawn: (
    cmd: string,
    args: string[],
    opts: { env: Record<string, string>; cwd?: string }
  ) => ChildLike
  makeToken: () => string
  /** true only when the listener proves it holds the token; the token is never sent */
  verifyHandshake: (baseUrl: string, token: string) => Promise<boolean>
  sleep: (ms: number) => Promise<void>
  now: () => number
}

/**
 * The only origin the app may ever talk to for the sidecar: plain HTTP on the
 * exact loopback address and port the child announced. Anything else (a
 * hostname, credentials, a path, another scheme) is refused before any
 * connection is made, so a token or secret can never be aimed elsewhere.
 */
export function sidecarOrigin(baseUrl: string): URL {
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    throw new Error('invalid sidecar origin')
  }
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('invalid sidecar origin')
  return url
}

/** The listener could not prove it is the sidecar this app launched. Fail closed. */
export class SidecarIdentityError extends Error {}

/**
 * Challenge-response identity proof (audit M3): send a fresh random
 * challenge, accept only the HMAC that the holder of the per-launch token
 * can produce. The token itself is never sent to an unverified listener,
 * so an impostor local process that grabbed a port learns nothing.
 * Redirects are refused, never followed to another program.
 */
export async function verifySidecarHandshake(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const origin = sidecarOrigin(baseUrl)
    const challenge = randomBytes(32).toString('hex')
    const r = await fetchImpl(`${origin.origin}/handshake`, {
      headers: { 'X-Jarvis-Challenge': challenge },
      redirect: 'error',
      signal: AbortSignal.timeout(1000)
    })
    if (r.redirected || (r.status >= 300 && r.status < 400) || !r.ok) return false
    const body = (await r.json().catch(() => null)) as { proof?: unknown } | null
    if (typeof body?.proof !== 'string') return false
    const expected = createHmac('sha256', token)
      .update(`jarvis-sidecar-handshake:${challenge}`)
      .digest()
    const supplied = Buffer.from(body.proof, 'hex')
    return supplied.length === expected.length && timingSafeEqual(supplied, expected)
  } catch {
    return false
  }
}

export type SidecarConfig = {
  command: string
  args: (port: number) => string[]
  cwd?: string
  baseEnv?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
}

export type RunningSidecar = {
  baseUrl: string
  token: string
  stop: () => void
  /** true once the child is known to have exited; its port may belong to anyone after that */
  exited: () => boolean
  /** called once per listener if the engine exits without stop() having been asked for */
  onExit: (cb: (code: number | null) => void) => void
}

/** A launch that cannot succeed by trying again. */
export class SidecarLaunchError extends Error {}

function launchError(command: string, error: Error): Error {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
    const hint =
      command === 'uv'
        ? ' Install uv (https://docs.astral.sh/uv/) and restart UPSC JARVIS.'
        : ' Reinstall it or check the configured path.'
    return new SidecarLaunchError(`could not start "${command}": command not found.${hint}`)
  }
  return new SidecarLaunchError(`could not start "${command}": ${error.message}`)
}

const POLL_MS = 250

/**
 * Starts the sidecar with a per-launch token (passed by env, never argv).
 * The sidecar binds port 0 itself and announces the OS-assigned port on
 * stdout, so no freed port is ever raced for (audit M3); startup resolves
 * only after the listener proves it holds the token via handshake.
 */
export async function startSidecar(cfg: SidecarConfig, deps: SidecarDeps): Promise<RunningSidecar> {
  const timeoutMs = cfg.timeoutMs ?? 30000
  if (cfg.signal?.aborted) throw new Error('sidecar startup cancelled')
  const token = deps.makeToken()
  const child = deps.spawn(cfg.command, cfg.args(0), {
    // The sidecar stops itself when this process is gone (force-kill cannot run the stop path below).
    env: { ...(cfg.baseEnv ?? {}), JARVIS_TOKEN: token, JARVIS_PARENT_PID: String(process.pid) },
    cwd: cfg.cwd
  })
  let exited: number | null | undefined
  let failed: Error | undefined
  let announced: number | undefined
  let announceFailed: Error | undefined
  child.announcedPort.then(
    (port) => {
      announced = port
    },
    (error: unknown) => {
      announceFailed = error instanceof Error ? error : new Error(String(error))
    }
  )
  let stopped = false
  const exitListeners = new Set<(code: number | null) => void>()
  child.once('exit', (code) => {
    exited = code
    if (!stopped) for (const cb of exitListeners) cb(code)
  })
  child.onError?.((error) => {
    failed = error
  })

  const stop = (): void => {
    if (stopped) return
    stopped = true
    if (exited === undefined && !failed) child.kill()
  }
  const onExit = (cb: (code: number | null) => void): void => {
    exitListeners.add(cb)
    if (exited !== undefined && !stopped) cb(exited)
  }
  const isExited = (): boolean => exited !== undefined || failed !== undefined
  const checkCancelled = (): void => {
    if (cfg.signal?.aborted) throw new Error('sidecar startup cancelled')
  }
  cfg.signal?.addEventListener('abort', stop, { once: true })
  try {
    const start = deps.now()
    for (;;) {
      checkCancelled()
      if (failed) throw launchError(cfg.command, failed)
      if (exited !== undefined) throw new Error(`sidecar exited with code ${exited}`)
      if (announceFailed)
        throw new Error(`sidecar did not announce its port: ${announceFailed.message}`)
      if (announced !== undefined) {
        if (!Number.isInteger(announced) || announced < 1 || announced > 65535)
          throw new Error(`sidecar announced an invalid port: ${announced}`)
        const baseUrl = `http://127.0.0.1:${announced}`
        const verified = await deps.verifyHandshake(baseUrl, token)
        checkCancelled()
        // The child may have died while its proof was in flight; after that a
        // stale listener can hold the port, so never hand out a ready sidecar.
        if (failed) throw launchError(cfg.command, failed)
        if (exited !== undefined) throw new Error(`sidecar exited with code ${exited}`)
        if (verified) return { baseUrl, token, stop, exited: isExited, onExit }
      }
      if (deps.now() - start >= timeoutMs)
        throw new Error(`sidecar did not become healthy within ${timeoutMs} ms`)
      await deps.sleep(POLL_MS)
    }
  } catch (error) {
    stop()
    throw error
  } finally {
    cfg.signal?.removeEventListener('abort', stop)
  }
}

type SidecarResources = { isPackaged: boolean; resourcesPath: string; platform: NodeJS.Platform }

function requirePackagedFile(path: string): void {
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new Error(
      `Missing packaged sidecar resource: ${path}. Reinstall a complete JARVIS package.`
    )
  }
}

/** Packaged launch cannot depend on a source checkout or uv on PATH. */
export function resolveSidecarCommand(
  appDir: string,
  env: Record<string, string | undefined>,
  resources?: SidecarResources
): Pick<SidecarConfig, 'command' | 'args' | 'baseEnv'> {
  if (resources?.isPackaged) {
    const root = resources.resourcesPath
    if (!isAbsolute(root)) throw new Error('Packaged sidecar resources path must be absolute')
    const command =
      env.JARVIS_SIDECAR_BIN ||
      join(root, 'jarvis-sidecar', resources.platform === 'win32' ? 'jarvis.exe' : 'jarvis')
    if (!isAbsolute(command))
      throw new Error('Packaged JARVIS_SIDECAR_BIN must be an absolute path')
    requirePackagedFile(command)
    if (resources.platform !== 'win32') {
      try {
        accessSync(command, constants.X_OK)
      } catch {
        throw new Error(
          `Missing executable permission for packaged sidecar: ${command}. Reinstall a complete JARVIS package.`
        )
      }
    }
    const config = join(root, 'config')
    const routing = join(config, 'routing.yaml')
    const syllabus = join(config, 'syllabus')
    const sources = join(config, 'current-affairs', 'sources.yaml')
    requirePackagedFile(routing)
    for (const name of ['essay', 'gs1', 'gs2', 'gs3', 'gs4', 'prelims', 'sociology']) {
      requirePackagedFile(join(syllabus, name + '.yaml'))
    }
    requirePackagedFile(sources)
    return {
      command,
      args: (p) => ['--port', String(p)],
      baseEnv: {
        JARVIS_PACKAGED_CONFIG: '1',
        JARVIS_ROUTING: routing,
        JARVIS_SYLLABUS_DIR: syllabus,
        JARVIS_CA_SOURCES: sources
      }
    }
  }
  const project = join(appDir, '..', 'sidecar')
  const override = env.JARVIS_SIDECAR_BIN
  if (override) {
    // Source smoke fixtures must not depend on a Unix shebang or Windows file association.
    if (override.toLowerCase().endsWith('.py')) {
      const fixtures = [
        'lecture_fixture.py',
        'syllabus_cover_fixture.py',
        'interview_room_fixture.py'
      ]
      if (
        !isAbsolute(override) ||
        override.startsWith('//') ||
        override.startsWith('\\') ||
        !fixtures.some((name) => override === join(appDir, 'e2e', name))
      )
        throw new Error(
          'Source JARVIS_SIDECAR_BIN must be the absolute path to a known Python fixture'
        )
      return {
        command: 'uv',
        args: (p) => [
          'run',
          '--locked',
          '--project',
          project,
          'python',
          override,
          '--port',
          String(p)
        ]
      }
    }
    return { command: override, args: (p) => ['--port', String(p)] }
  }
  return {
    command: 'uv',
    args: (p) => ['run', '--project', project, 'python', '-m', 'jarvis', '--port', String(p)]
  }
}
