// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { buildPreloadExtensions, type PreloadExtension } from './extensions'

type Demo = {
  open: (url: string) => Promise<unknown>
  onChange: (listener: (payload: unknown) => void) => () => void
}
const demo: PreloadExtension<Demo> = ({ invoke, on }) => ({
  open: (url) => invoke('open', url),
  onChange: (listener) => on('changed', listener)
})

function ipc(): Record<'invoke' | 'on' | 'removeListener', ReturnType<typeof vi.fn>> {
  return { invoke: vi.fn(async () => true), on: vi.fn(), removeListener: vi.fn() }
}

describe('preload extensions', () => {
  it('no installed extension touches ipcRenderer itself', () => {
    const sources = import.meta.glob<string>('./ext/*.ts', {
      eager: true,
      query: '?raw',
      import: 'default'
    })
    for (const [path, source] of Object.entries(sources))
      expect(source, path).not.toContain('ipcRenderer')
  })

  it('exposes named functions bound to the own channels, without the Electron event', async () => {
    const renderer = ipc()
    const exposed = buildPreloadExtensions(
      { './ext/focus-browser.ts': { default: demo } },
      renderer as never,
      vi.fn()
    ) as { 'focus-browser': Demo }
    expect(Object.keys(exposed['focus-browser'])).toEqual(['open', 'onChange'])
    await exposed['focus-browser'].open('https://upsc.gov.in')
    expect(renderer.invoke).toHaveBeenCalledExactlyOnceWith(
      'ext:focus-browser:open',
      'https://upsc.gov.in'
    )
    const listener = vi.fn()
    const stop = exposed['focus-browser'].onChange(listener)
    const [channel, relay] = renderer.on.mock.calls[0]
    expect(channel).toBe('ext:focus-browser:changed')
    relay({ sender: renderer }, 7)
    expect(listener).toHaveBeenCalledExactlyOnceWith(7)
    stop()
    expect(renderer.removeListener).toHaveBeenCalledExactlyOnceWith(channel, relay)
  })

  it('leaves out a broken extension and keeps the others', () => {
    const renderer = ipc()
    const onError = vi.fn()
    const exposed = buildPreloadExtensions(
      {
        './ext/Bad.ts': { default: demo },
        './ext/empty.ts': { default: () => ({}) },
        './ext/none.ts': {},
        './ext/object.ts': { default: () => ({ ipc: renderer }) },
        './ext/good.ts': { default: demo }
      },
      renderer as never,
      onError
    )
    expect(Object.keys(exposed)).toEqual(['good'])
    expect(onError.mock.calls.map(([path]) => path)).toEqual([
      './ext/Bad.ts',
      './ext/empty.ts',
      './ext/none.ts',
      './ext/object.ts'
    ])
  })

  it('unsubscribes a broken extension that listened while building', () => {
    const renderer = ipc()
    const listener = vi.fn()
    const exposed = buildPreloadExtensions(
      {
        './ext/leaky.ts': {
          default: ({ on }: { on: (verb: string, fn: (payload: unknown) => void) => () => void }) => {
            on('changed', listener)
            throw new Error('boom')
          }
        },
        './ext/good.ts': { default: demo }
      },
      renderer as never,
      vi.fn()
    )
    expect(Object.keys(exposed)).toEqual(['good'])
    const [channel, relay] = renderer.on.mock.calls[0]
    expect(channel).toBe('ext:leaky:changed')
    expect(renderer.removeListener).toHaveBeenCalledExactlyOnceWith(channel, relay)
  })
})
