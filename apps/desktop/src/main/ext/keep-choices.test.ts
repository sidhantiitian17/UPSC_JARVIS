// @vitest-environment node
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import register from './keep-choices'

it('writes what the window has saved to disk now', () => {
  let handler: (window: BrowserWindow) => unknown = () => undefined
  register({ handle: (_verb: string, next: typeof handler) => (handler = next) } as never)
  const flushStorageData = vi.fn()
  handler({ webContents: { session: { flushStorageData } } } as unknown as BrowserWindow)
  expect(flushStorageData).toHaveBeenCalledOnce()
})
