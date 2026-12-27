import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import start from './look'

const showOpenDialog = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  app: { getPath: () => '/nowhere/at/all' },
  dialog: { showOpenDialog }
}))

const handlers = new Map<string, (window: BrowserWindow) => unknown>()
start({
  handle: (verb, handler) => void handlers.set(verb, handler)
} as Parameters<typeof start>[0])
const add = (focused = true): unknown =>
  handlers.get('add')!({
    isVisible: () => true,
    isFocused: () => focused
  } as unknown as BrowserWindow)

it('answers null when the owner cancels or the window is not in front', async () => {
  expect(await add(false)).toBeNull()
  expect(showOpenDialog).not.toHaveBeenCalled()
  showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await add()).toBeNull()
})

it('names a picked file it could not use', async () => {
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/holiday.jpg'] })
  expect(await add()).toEqual({ pictures: {}, unused: ['holiday.jpg'] })
})
