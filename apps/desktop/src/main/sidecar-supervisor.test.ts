// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { SidecarLaunchError, type RunningSidecar } from './sidecar'
import { superviseSidecar } from './sidecar-supervisor'

function fakeRunning(): RunningSidecar & { crash: (code: number) => void; stopped: boolean } {
  const listeners: ((code: number | null) => void)[] = []
  let exitCode: number | null | undefined
  return {
    baseUrl: 'http://127.0.0.1:1',
    token: 't',
    stopped: false,
    stop() {
      this.stopped = true
    },
    exited: () => exitCode !== undefined,
    onExit(cb) {
      listeners.push(cb)
      if (exitCode !== undefined) cb(exitCode)
    },
    crash(code) {
      exitCode = code
      for (const cb of listeners) cb(code)
    }
  }
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('superviseSidecar', () => {
  it('retries one transient startup failure and becomes ready', async () => {
    const running = fakeRunning()
    const start = vi
      .fn<() => Promise<RunningSidecar>>()
      .mockRejectedValueOnce(new Error('sidecar exited with code 1'))
      .mockResolvedValueOnce(running)
    const onReady = vi.fn(async () => {})
    const onDown = vi.fn()
    superviseSidecar({ start, onReady, onDown, log: () => {} })
    await settle()
    expect(start).toHaveBeenCalledTimes(2)
    expect(onReady).toHaveBeenCalledWith(running)
    expect(onDown).not.toHaveBeenCalledWith(expect.any(String))
  })

  it('does not retry a missing command and reports it', async () => {
    const start = vi.fn(async (): Promise<RunningSidecar> => {
      throw new SidecarLaunchError('could not start "uv": command not found')
    })
    const onDown = vi.fn()
    superviseSidecar({ start, onReady: async () => {}, onDown, log: () => {} })
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(onDown).toHaveBeenLastCalledWith(expect.stringMatching(/command not found/))
  })

  it('restarts after a crash and gives up with a clear message', async () => {
    const launches = [fakeRunning(), fakeRunning(), fakeRunning()]
    let next = 0
    const start = vi.fn(async () => launches[next++])
    const onDown = vi.fn()
    superviseSidecar({ start, onReady: async () => {}, onDown, log: () => {}, maxRestarts: 2 })
    await settle()
    launches[0].crash(1)
    await settle()
    expect(onDown).toHaveBeenLastCalledWith(undefined)
    launches[1].crash(1)
    await settle()
    launches[2].crash(9)
    await settle()
    expect(start).toHaveBeenCalledTimes(3)
    expect(onDown).toHaveBeenLastCalledWith(expect.stringMatching(/stopped unexpectedly.*9/))
  })

  it('stops the engine when becoming ready fails, instead of leaving it running unseen', async () => {
    const running = fakeRunning()
    const onDown = vi.fn()
    superviseSidecar({
      start: async () => running,
      onReady: async () => {
        throw new Error('the restored study records could not be read')
      },
      onDown,
      log: () => {}
    })
    await settle()
    expect(running.stopped).toBe(true)
    expect(onDown).toHaveBeenLastCalledWith('the restored study records could not be read')
  })

  it('never restarts after stop', async () => {
    const running = fakeRunning()
    const start = vi.fn(async () => running)
    const supervisor = superviseSidecar({
      start,
      onReady: async () => {},
      onDown: () => {},
      log: () => {}
    })
    await settle()
    supervisor.stop()
    running.crash(0)
    await settle()
    expect(running.stopped).toBe(true)
    expect(start).toHaveBeenCalledTimes(1)
  })
})

describe('superviseSidecar exit during onReady (audit M3 hold)', () => {
  it('does not stay ready when the child exits while onReady is running', async () => {
    const first = fakeRunning()
    const second = fakeRunning()
    const launches = [first, second]
    let next = 0
    const start = vi.fn(async () => launches[next++])
    const onDown = vi.fn()
    const onReady = vi.fn(async (running: RunningSidecar) => {
      // The engine dies mid-onReady (a stale listener may take its port);
      // onReady still resolves, but the supervisor must restart, not stay ready.
      if (running === first) first.crash(1)
    })
    superviseSidecar({ start, onReady, onDown, log: () => {} })
    await settle()
    await settle()
    expect(start).toHaveBeenCalledTimes(2)
    expect(onDown).toHaveBeenCalledWith(undefined)
  })

  it('restarts instead of giving up when onReady fails because the child exited', async () => {
    const first = fakeRunning()
    const second = fakeRunning()
    const launches = [first, second]
    let next = 0
    const start = vi.fn(async () => launches[next++])
    const onDown = vi.fn()
    const onReady = vi.fn(async (running: RunningSidecar) => {
      if (running === first) {
        first.crash(1)
        throw new Error('the local engine could not prove its identity; no secrets were sent')
      }
    })
    superviseSidecar({ start, onReady, onDown, log: () => {} })
    await settle()
    await settle()
    expect(start).toHaveBeenCalledTimes(2)
    expect(onDown).not.toHaveBeenCalledWith(expect.stringMatching(/could not prove/))
  })
})
