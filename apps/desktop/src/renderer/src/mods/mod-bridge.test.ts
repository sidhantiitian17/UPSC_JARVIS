import { describe, expect, it, vi } from 'vitest'
import { ModBridge, type ModServices } from './mod-bridge'
import type { Capability } from './mod-packages'

const all: Capability[] = [
  'study.today',
  'study.plan',
  'study.progress',
  'timer.read',
  'navigate',
  'toast',
  'storage'
]

type Posted = Record<string, unknown>

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- inferred mocks
function setup(granted: Capability[] = all) {
  const posted: Posted[] = []
  const services = {
    today: vi.fn(async () => ({ dueCards: 3 })),
    plan: vi.fn(async () => {
      throw new Error('GET http://127.0.0.1:5123 token=secret')
    }),
    progress: vi.fn(async () => ({ streak: 1 })),
    timer: vi.fn(() => ({ status: 'idle' })),
    navigate: vi.fn(() => true),
    toast: vi.fn(),
    storageGet: vi.fn(async () => 1),
    storageSet: vi.fn(async () => undefined)
  } satisfies ModServices
  const seen = { ready: vi.fn(), error: vi.fn(), fatal: vi.fn() }
  let now = 0
  const bridge = new ModBridge({
    id: 'focus-band',
    version: '1.0.0',
    slot: 'band',
    granted,
    theme: () => ({ bg: '#000000' }),
    services,
    post: (message) => posted.push(message),
    onReady: seen.ready,
    onError: seen.error,
    onFatal: seen.fatal,
    now: () => now
  })
  let id = 0
  const call = async (method: unknown, params?: unknown): Promise<Posted> => {
    const mine = ++id
    bridge.handle({ jarvisMod: 1, type: 'call', id: mine, method, params })
    await vi.waitFor(() => expect(posted.some((m) => m.id === mine)).toBe(true))
    return posted.find((m) => m.type === 'result' && m.id === mine)!
  }
  return { bridge, posted, services, seen, call, tick: (ms: number) => (now += ms) }
}

describe('mod bridge', () => {
  it('starts a frame with its slot and permissions and nothing else', () => {
    const { bridge, posted, seen } = setup(['toast'])
    bridge.handle({ jarvisMod: 1, type: 'hello' })
    expect(posted).toEqual([
      {
        jarvisHost: 1,
        type: 'init',
        id: 'focus-band',
        version: '1.0.0',
        slot: 'band',
        capabilities: ['toast'],
        theme: { bg: '#000000' }
      }
    ])
    bridge.handle({ jarvisMod: 1, type: 'ready' })
    expect(seen.ready).toHaveBeenCalledOnce()
  })

  it('refuses every capability that was not given, without touching the service', async () => {
    const { call, services } = setup([])
    for (const [method, params] of [
      ['study.today', {}],
      ['study.plan', {}],
      ['study.progress', {}],
      ['timer.read', {}],
      ['navigate', { screen: 'today' }],
      ['toast', { text: 'hi' }],
      ['storage.get', { key: 'a' }],
      ['storage.set', { key: 'a', value: 1 }]
    ] as const)
      expect(await call(method, params), method).toMatchObject({ ok: false, code: 'denied' })
    for (const service of Object.values(services)) expect(service).not.toHaveBeenCalled()
  })

  it('has no way to name an arbitrary request, even through object prototypes', async () => {
    const { call } = setup()
    for (const method of ['api', 'GET /settings', 'constructor', '__proto__', 'toString', 7, null])
      expect(await call(method, {})).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('checks parameters and hides internal error text', async () => {
    const { call, services } = setup()
    expect(await call('study.today')).toMatchObject({ ok: true, value: { dueCards: 3 } })
    const failed = await call('study.plan')
    expect(failed).toMatchObject({ ok: false, code: 'unavailable' })
    expect(JSON.stringify(failed)).not.toMatch(/secret|127\.0\.0\.1/)
    expect(await call('navigate', { screen: '../settings' })).toMatchObject({ code: 'invalid' })
    expect(await call('toast', { text: 'x'.repeat(201) })).toMatchObject({ code: 'invalid' })
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(await call('storage.set', { key: 'a', value: cyclic })).toMatchObject({
      code: 'invalid'
    })
    expect(services.navigate).not.toHaveBeenCalled()
    expect(services.storageSet).not.toHaveBeenCalled()
  })

  it('limits requests and recovers after the window', async () => {
    const { call, tick } = setup()
    for (let i = 0; i < 6; i++)
      expect(await call('toast', { text: 'a' })).toMatchObject({ ok: true })
    expect(await call('toast', { text: 'a' })).toMatchObject({ code: 'limited' })
    for (let i = 0; i < 53; i++) await call('timer.read')
    expect(await call('timer.read')).toMatchObject({ code: 'limited' })
    tick(10_001)
    expect(await call('timer.read')).toMatchObject({ ok: true })
  })

  it('stops a flood, an unresponsive mod and a mod that fails to start, once', () => {
    const flood = setup()
    for (let i = 0; i < 600; i++) flood.bridge.handle({ junk: i })
    expect(flood.seen.fatal).toHaveBeenCalledOnce()

    const hung = setup()
    hung.bridge.handle({ jarvisMod: 1, type: 'ready' })
    for (let i = 0; i < 3; i++) hung.bridge.ping()
    hung.bridge.handle({ jarvisMod: 1, type: 'pong' })
    for (let i = 0; i < 3; i++) expect(hung.bridge.ping()).toBe(true)
    expect(hung.bridge.ping()).toBe(false)
    expect(hung.seen.fatal).toHaveBeenCalledWith('The mod stopped responding.')

    const broken = setup()
    broken.bridge.handle({ jarvisMod: 1, type: 'error', message: 'TypeError: x (line 2)' })
    expect(broken.seen.fatal).toHaveBeenCalledWith('TypeError: x (line 2)')
  })

  it('refuses storage the sidecar cannot serve, without touching the service', async () => {
    const { call, services } = setup()
    // A lone surrogate cannot be sent as UTF-8 JSON; deep nesting breaks the
    // sidecar reply; NaN would silently delete the key instead of saving.
    expect(await call('storage.set', { key: 'bad\ud800', value: 1 })).toMatchObject({
      code: 'invalid'
    })
    expect(await call('storage.get', { key: 'bad\ud800' })).toMatchObject({ code: 'invalid' })
    expect(await call('storage.set', { key: 'a', value: 'bad\ud800' })).toMatchObject({
      code: 'invalid'
    })
    let deep: unknown = 1
    for (let i = 0; i < 150; i++) deep = [deep]
    expect(await call('storage.set', { key: 'a', value: deep })).toMatchObject({
      code: 'invalid'
    })
    expect(await call('storage.set', { key: 'a', value: Number.NaN })).toMatchObject({
      code: 'invalid'
    })
    expect(services.storageSet).not.toHaveBeenCalled()
    expect(services.storageGet).not.toHaveBeenCalled()
  })

  it('reports an error message that can be sent as UTF-8', () => {
    const { bridge, seen } = setup()
    bridge.handle({ jarvisMod: 1, type: 'ready' })
    // Slicing at 500 must not split a surrogate pair into a lone surrogate,
    // which the sidecar cannot accept when the error is reported to it.
    bridge.handle({ jarvisMod: 1, type: 'error', message: `${'x'.repeat(499)}\u{1f600}tail` })
    const reported = seen.error.mock.calls[0][0] as string
    expect(reported).not.toMatch(/[\ud800-\udfff]/)
    bridge.handle({ jarvisMod: 1, type: 'error', message: 'bad \ud800 error' })
    expect(seen.error.mock.calls[1][0]).not.toMatch(/[\ud800-\udfff]/)
  })

  it('keeps a running mod up after a later error', () => {
    const { bridge, seen } = setup()
    bridge.handle({ jarvisMod: 1, type: 'ready' })
    bridge.handle({ jarvisMod: 1, type: 'error', message: 'y'.repeat(900) })
    expect(seen.fatal).not.toHaveBeenCalled()
    expect(seen.error.mock.calls[0][0]).toHaveLength(500)
  })
})
