// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { startMainExtensions, type MainExtension } from './extensions'
import { createPermissionGrants } from './permission-grants'

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

function setup(files: Record<string, unknown>): {
  handlers: Map<string, Handler>
  contents: EventEmitter & { send: ReturnType<typeof vi.fn> }
  own: BrowserWindow
  grants: ReturnType<typeof createPermissionGrants>
  onError: ReturnType<typeof vi.fn>
  call: (channel: string, event: string, ...args: unknown[]) => unknown
} {
  const handlers = new Map<string, Handler>()
  const contents = Object.assign(new EventEmitter(), { send: vi.fn() })
  const own = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow
  const grants = createPermissionGrants()
  const onError = vi.fn()
  startMainExtensions(
    Object.fromEntries(Object.entries(files).map(([path, start]) => [path, { default: start }])),
    {
      ipc: {
        handle: (channel, handler) => {
          if (handlers.has(channel)) throw new Error(`second handler for ${channel}`)
          handlers.set(channel, handler)
        },
        removeHandler: (channel) => void handlers.delete(channel)
      },
      ownWindow: (event) => ((event as unknown) === 'own' ? own : null),
      isOwn: (window) => window === own,
      grants,
      api: async () => ({ status: 200, body: 'sidecar' }),
      onError
    }
  )
  const call = (channel: string, event: string, ...args: unknown[]): unknown =>
    handlers.get(channel)?.(event as unknown as IpcMainInvokeEvent, ...args)
  return { handlers, contents, own, grants, onError, call }
}

describe('main-process extensions', () => {
  it('answers the own page and refuses any other sender before the handler runs', async () => {
    const seen = vi.fn(async (_window: BrowserWindow, name: unknown) => name)
    const start: MainExtension = ({ handle, api }) => {
      handle('echo', seen)
      handle('study', () => api({ method: 'GET', path: '/health' }))
    }
    const { call, own, handlers, onError } = setup({ './ext/focus-browser.ts': start })
    expect([...handlers.keys()]).toEqual(['ext:focus-browser:echo', 'ext:focus-browser:study'])
    expect(() => call('ext:focus-browser:echo', 'foreign', 'x')).toThrow('untrusted sender')
    expect(seen).not.toHaveBeenCalled()
    expect(await call('ext:focus-browser:echo', 'own', 'x')).toBe('x')
    expect(seen).toHaveBeenCalledExactlyOnceWith(own, 'x')
    expect(await call('ext:focus-browser:study', 'own')).toEqual({ status: 200, body: 'sidecar' })
    expect(onError).not.toHaveBeenCalled()
  })

  it.each<[string, string, unknown]>([
    ['a badly named file', './ext/Bad_Name.ts', () => undefined],
    ['no start function', './ext/bad.ts', undefined],
    [
      'a channel outside its prefix',
      './ext/bad.ts',
      (({ handle }) => handle('x:other', vi.fn())) as MainExtension
    ],
    [
      'a channel used twice',
      './ext/bad.ts',
      (({ handle }) => {
        handle('same', vi.fn())
        handle('same', vi.fn())
      }) as MainExtension
    ]
  ])('leaves out an extension with %s and keeps the others', (_why, path, start) => {
    const good: MainExtension = ({ handle }) => handle('ok', () => 1)
    const { handlers, onError } = setup({ [path]: start, './ext/good.ts': good })
    expect([...handlers.keys()]).toEqual(['ext:good:ok'])
    expect(onError).toHaveBeenCalledExactlyOnceWith(path, expect.any(Error))
  })

  it('sends and grants only to windows of this app', () => {
    let own!: BrowserWindow
    const foreign = { webContents: {}, isDestroyed: () => false } as unknown as BrowserWindow
    const start: MainExtension = ({ handle, send, grant }) => {
      handle('go', (window) => {
        own = window
        send(window, 'changed', 3)
        return grant(window, 'microphone', () => true)
      })
      handle('foreign-send', () => send(foreign, 'changed'))
      handle('foreign-grant', () => grant(foreign, 'camera', () => true))
    }
    const { call, contents, grants } = setup({ './ext/voice.ts': start })
    const revoke = call('ext:voice:go', 'own') as () => void
    expect(contents.send).toHaveBeenCalledExactlyOnceWith('ext:voice:changed', 3)
    expect(grants.allows(own.webContents, 'media', { mediaTypes: ['audio'] })).toBe(true)
    revoke()
    expect(grants.allows(own.webContents, 'media', { mediaTypes: ['audio'] })).toBe(false)
    expect(() => call('ext:voice:foreign-send', 'own')).toThrow('foreign window')
    expect(() => call('ext:voice:foreign-grant', 'own')).toThrow('foreign window')
  })
})

describe('main-process extension cleanup', () => {
  it('keeps undoing, reports, and starts the rest when one undo step throws', () => {
    const handlers = new Map<string, Handler>()
    const onError = vi.fn()
    const bad: MainExtension = ({ handle }) => {
      handle('one', () => 1)
      handle('two', () => 2)
      throw new Error('boom')
    }
    const good: MainExtension = ({ handle }) => handle('ok', () => 1)
    startMainExtensions(
      { './ext/bad.ts': { default: bad }, './ext/good.ts': { default: good } },
      {
        ipc: {
          handle: (channel, handler) => void handlers.set(channel, handler),
          removeHandler: (channel) => {
            if (channel === 'ext:bad:one') throw new Error('cannot remove')
            handlers.delete(channel)
          }
        },
        ownWindow: () => null,
        isOwn: () => false,
        grants: createPermissionGrants(),
        api: async () => ({ status: 200, body: null }),
        onError
      }
    )
    expect([...handlers.keys()]).toEqual(['ext:bad:one', 'ext:good:ok'])
    expect(onError).toHaveBeenCalledExactlyOnceWith('./ext/bad.ts', expect.any(Error))
  })
})
