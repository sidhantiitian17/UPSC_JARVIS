// @vitest-environment node
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveSidecarCommand, startSidecar, type ChildLike, type SidecarDeps } from './sidecar'

function fakeChild(): ChildLike & { killed: boolean; exit: (code: number | null) => void } {
  let onExit: ((c: number | null) => void) | undefined
  return {
    killed: false,
    announcedPort: Promise.resolve(40123),
    kill() {
      this.killed = true
    },
    once(_ev, cb) {
      onExit = cb
    },
    exit(code) {
      onExit?.(code)
    }
  }
}

function deps(over: Partial<SidecarDeps> = {}): {
  d: SidecarDeps
  child: ReturnType<typeof fakeChild>
  spawn: ReturnType<typeof vi.fn>
} {
  const child = fakeChild()
  const spawn = vi.fn(() => child)
  let t = 0
  const d: SidecarDeps = {
    spawn,
    makeToken: () => 'f'.repeat(64),
    verifyHandshake: async () => true,
    sleep: async (ms) => {
      t += ms
    },
    now: () => t,
    ...over
  }
  return { d, child, spawn }
}

const cfg = {
  command: 'uv',
  args: (p: number) => ['run', 'python', '-m', 'jarvis', '--port', String(p)]
}

describe('startSidecar', () => {
  it('starts on a loopback URL with the token passed by environment, never argv', async () => {
    const { d, spawn } = deps()
    const s = await startSidecar(cfg, d)
    expect(s.baseUrl).toBe('http://127.0.0.1:40123')
    expect(s.token).toHaveLength(64)
    const [cmd, args, opts] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string> }
    ]
    expect(cmd).toBe('uv')
    expect(args.join(' ')).not.toContain(s.token)
    expect(opts.env.JARVIS_TOKEN).toBe(s.token)
  })

  it('tells the sidecar which app process started it, so it can stop when that process is force-killed', async () => {
    const { d, spawn } = deps()
    await startSidecar(cfg, d)
    const [, , opts] = spawn.mock.calls[0] as unknown as [
      string,
      string[],
      { env: Record<string, string> }
    ]
    expect(opts.env.JARVIS_PARENT_PID).toBe(String(process.pid))
  })

  it('waits for the handshake proof with retries before resolving', async () => {
    let calls = 0
    const { d } = deps({ verifyHandshake: async () => ++calls >= 4 })
    await startSidecar(cfg, d)
    expect(calls).toBe(4)
  })

  it('kills the child and rejects when the handshake never succeeds', async () => {
    const { d, child } = deps({ verifyHandshake: async () => false })
    await expect(startSidecar({ ...cfg, timeoutMs: 1000 }, d)).rejects.toThrow(
      /did not become healthy/
    )
    expect(child.killed).toBe(true)
  })

  it('rejects immediately when the child exits early', async () => {
    const { d, child } = deps({
      verifyHandshake: async () => {
        child.exit(3)
        return false
      }
    })
    await expect(startSidecar(cfg, d)).rejects.toThrow(/exited with code 3/)
  })

  it('aborts startup and kills the child while the handshake is still in flight', async () => {
    const controller = new AbortController()
    let handshake: (value: boolean) => void = () => undefined
    const { d, child } = deps({
      verifyHandshake: () =>
        new Promise((resolve) => {
          handshake = resolve
        })
    })
    const pending = startSidecar({ ...cfg, signal: controller.signal }, d)
    const rejected = expect(pending).rejects.toThrow(/cancelled/)
    await vi.waitFor(() => expect(d.spawn).toHaveBeenCalled())
    controller.abort()
    expect(child.killed).toBe(true)
    handshake(true)
    await rejected
  })

  it('does not spawn a sidecar if quitting before startup', async () => {
    const controller = new AbortController()
    controller.abort()
    const { d, spawn } = deps()
    await expect(startSidecar({ ...cfg, signal: controller.signal }, d)).rejects.toThrow(
      /cancelled/
    )
    expect(spawn).not.toHaveBeenCalled()
  })

  it('starts the sidecar on port 0 and uses the port it announces', async () => {
    const { d, spawn } = deps()
    const s = await startSidecar(cfg, d)
    const [, args] = spawn.mock.calls[0] as unknown as [string, string[]]
    expect(args).toContain('--port')
    expect(args).toContain('0')
    expect(s.baseUrl).toBe('http://127.0.0.1:40123')
  })

  it('stop() kills the child', async () => {
    const { d, child } = deps()
    const s = await startSidecar(cfg, d)
    s.stop()
    expect(child.killed).toBe(true)
  })
})

describe('resolveSidecarCommand', () => {
  it('uses uv with the sidecar project directory and no secrets in arguments', () => {
    const c = resolveSidecarCommand('/repo/apps/desktop', {})
    expect(c.command).toBe('uv')
    const args = c.args(5555)
    expect(args).toContain('--port')
    expect(args).toContain('5555')
    expect(args.join(' ')).toMatch(/apps[\\/]sidecar/)
  })

  it('allows an explicit override for packaged builds', () => {
    const c = resolveSidecarCommand('/x', { JARVIS_SIDECAR_BIN: '/opt/jarvis-sidecar' })
    expect(c.command).toBe('/opt/jarvis-sidecar')
    expect(c.args(7)).toEqual(['--port', '7'])
  })
})

describe('packaged sidecar resource contract', () => {
  it('uses packaged Windows resources, never checkout, and rejects missing files and relative overrides', () => {
    const root = mkdtempSync(join(tmpdir(), 'jarvis-package-'))
    const config = join(root, 'config')
    const expected = join(root, 'jarvis-sidecar', 'jarvis.exe')
    const inputs = { isPackaged: true, resourcesPath: root, platform: 'win32' as const }
    const resolve = (
      env: Record<string, string | undefined> = {}
    ): ReturnType<typeof resolveSidecarCommand> =>
      resolveSidecarCommand('/unrelated/checkout', env, inputs)
    try {
      expect(() => resolve()).toThrow(/packaged sidecar.*jarvis.exe/i)
      mkdirSync(join(root, 'jarvis-sidecar'))
      writeFileSync(expected, 'synthetic fixture')
      expect(() => resolve()).toThrow(/routing.yaml/)
      mkdirSync(join(config, 'syllabus'), { recursive: true })
      mkdirSync(join(config, 'current-affairs'))
      writeFileSync(join(config, 'routing.yaml'), '')
      writeFileSync(join(config, 'current-affairs', 'sources.yaml'), '')
      for (const name of ['essay', 'gs1', 'gs2', 'gs3', 'gs4', 'prelims', 'sociology']) {
        writeFileSync(join(config, 'syllabus', name + '.yaml'), '')
      }
      const resolved = resolve()
      expect(resolved.command).toBe(expected)
      expect(resolved.args(5555)).toEqual(['--port', '5555'])
      expect(resolved.baseEnv).toEqual({
        JARVIS_PACKAGED_CONFIG: '1',
        JARVIS_ROUTING: join(config, 'routing.yaml'),
        JARVIS_SYLLABUS_DIR: join(config, 'syllabus'),
        JARVIS_CA_SOURCES: join(config, 'current-affairs', 'sources.yaml')
      })
      expect(() => resolve({ JARVIS_SIDECAR_BIN: 'jarvis.exe' })).toThrow(/absolute/i)
      expect(resolve({ JARVIS_SIDECAR_BIN: expected }).command).toBe(expected)
      expect(() => resolve({ JARVIS_SIDECAR_BIN: config })).toThrow(
        /Missing packaged sidecar resource/
      )
      const posixCommand = join(root, 'jarvis-sidecar', 'jarvis')
      writeFileSync(posixCommand, 'synthetic fixture', { mode: 0o600 })
      const posixResolve = (): ReturnType<typeof resolveSidecarCommand> =>
        resolveSidecarCommand('/x', {}, { ...inputs, platform: 'linux' })
      if (process.platform !== 'win32') {
        expect(posixResolve).toThrow(/executable permission/)
      }
      chmodSync(posixCommand, 0o700)
      expect(posixResolve().command).toBe(posixCommand)
      rmSync(join(config, 'syllabus', 'gs3.yaml'))
      expect(() => resolve()).toThrow(/gs3.yaml/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('startSidecar failures', () => {
  it('rejects with the missing command instead of crashing when the launch itself fails', async () => {
    let fail: ((e: Error) => void) | undefined
    const child = fakeChild()
    const { d } = deps({
      spawn: () => ({
        ...child,
        onError: (cb) => {
          fail = cb
        }
      }),
      verifyHandshake: async () => false,
      sleep: async () => {
        fail?.(Object.assign(new Error('spawn uv ENOENT'), { code: 'ENOENT' }))
      }
    })
    await expect(startSidecar(cfg, d)).rejects.toThrow(/could not start "uv".*not found/i)
  })

  it('reports an unexpected exit after it was ready, but not one caused by stop', async () => {
    const first = deps()
    const running = await startSidecar(cfg, first.d)
    const seen = vi.fn()
    running.onExit(seen)
    first.child.exit(7)
    expect(seen).toHaveBeenCalledWith(7)

    const second = deps()
    const stopped = await startSidecar(cfg, second.d)
    const ignored = vi.fn()
    stopped.onExit(ignored)
    stopped.stop()
    second.child.exit(0)
    expect(ignored).not.toHaveBeenCalled()
  })
})
