// @vitest-environment node
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import register from './window-buttons'

function start(maximised = false): { press: (button: unknown) => void; window: BrowserWindow } {
  let handler: (window: BrowserWindow, ...args: unknown[]) => unknown = () => undefined
  register({ handle: (_verb: string, next: typeof handler) => (handler = next) } as never)
  const window = {
    close: vi.fn(),
    minimize: vi.fn(),
    maximize: vi.fn(),
    unmaximize: vi.fn(),
    isMaximized: () => maximised
  } as unknown as BrowserWindow
  return { press: (button) => handler(window, button), window }
}

it('closes, minimises and changes the size of the window it was pressed in', () => {
  const { press, window } = start()
  press('close')
  press('minimise')
  press('full-size')
  expect(window.close).toHaveBeenCalledOnce()
  expect(window.minimize).toHaveBeenCalledOnce()
  expect(window.maximize).toHaveBeenCalledOnce()
})

it('brings a full-size window back', () => {
  const { press, window } = start(true)
  press('full-size')
  expect(window.unmaximize).toHaveBeenCalledOnce()
  expect(window.maximize).not.toHaveBeenCalled()
})

it('does nothing for anything else', () => {
  const { press, window } = start()
  press('destroy')
  press({ close: true })
  expect(window.close).not.toHaveBeenCalled()
})
