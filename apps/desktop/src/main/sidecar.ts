import { isAbsolute, join } from 'path'
import { accessSync, constants, existsSync, statSync } from 'fs'

export type ChildLike = {
  kill: () => void
  once: (event: 'exit', cb: (code: number | null) => void) => void
  /** the launch itself failed (for example the command does not exist); no 'exit' follows */
  onError?: (cb: (error: Error) => void) => void
}

export type SidecarDeps = {
  spawn: (
    cmd: string,
    args: string[],
    opts: { env: Record<string, string>; cwd?: string }
  ) => ChildLike
  findFreePort: () => Promise<number>
  makeToken: () => string
  fetchHealth: (baseUrl: string, token: string) => Promise<boolean>
  sleep: (ms: number) => Promise<void>
  now: () => number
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
  /** called once if the engine exits without stop() having been asked for */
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

/** Starts the sidecar on a random loopback port with a per-launch token (passed by env, never argv). */
export async function startSidecar(cfg: SidecarConfig, deps: SidecarDeps): Promise<RunningSidecar> {
  const timeoutMs = cfg.timeoutMs ?? 30000
  const port = await deps.findFreePort()
  if (cfg.signal?.aborted) throw new Error('sidecar startup cancelled')
  const token = deps.makeToken()
  const baseUrl = `http://127.0.0.1:${port}`
  const child = deps.spawn(cfg.command, cfg.args(port), {
    // The sidecar stops itself when this process is gone (force-kill cannot run the stop path below).
    env: { ...(cfg.baseEnv ?? {}), JARVIS_TOKEN: token, JARVIS_PARENT_PID: String(process.pid) },
    cwd: cfg.cwd
  })
  let exited: number | null | undefined
  let failed: Error | undefined
  let stopped = false
  let exitListener: ((code: number | null) => void) | undefined
  child.once('exit', (code) => {
    exited = code
    if (!stopped) exitListener?.(code)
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
    exitListener = cb
    if (exited !== undefined && !stopped) cb(exited)
  }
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
      const healthy = await deps.fetchHealth(baseUrl, token)
      checkCancelled()
      if (healthy) break
      if (deps.now() - start >= timeoutMs)
        throw new Error(`sidecar did not become healthy within ${timeoutMs} ms`)
      await deps.sleep(POLL_MS)
    }
    return { baseUrl, token, stop, onExit }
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
