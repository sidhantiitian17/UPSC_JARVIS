import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import start from './ocr-engine'

const showOpenDialog = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ dialog: { showOpenDialog } }))

type Pick = (window: BrowserWindow) => Promise<string | null>

function setup(): Pick {
  let pick: Pick | undefined
  start({
    handle: (verb, handler) => {
      expect(verb).toBe('pick')
      pick = handler as Pick
    }
  } as Parameters<typeof start>[0])
  return pick!
}
const window = (focused = true): BrowserWindow =>
  ({ isVisible: () => true, isFocused: () => focused }) as unknown as BrowserWindow

it('returns the picked file, or null when the owner cancels', async () => {
  const pick = setup()
  showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\T\\tesseract.exe'] })
  expect(await pick(window())).toBe('C:\\T\\tesseract.exe')
  showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await pick(window())).toBeNull()
})

it('opens one dialog at a time and only for the focused window', async () => {
  const pick = setup()
  showOpenDialog.mockClear()
  expect(await pick(window(false))).toBeNull()
  let finish: (value: unknown) => void = () => {}
  showOpenDialog.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
  const first = pick(window())
  expect(await pick(window())).toBeNull()
  finish({ canceled: true, filePaths: [] })
  await first
  expect(showOpenDialog).toHaveBeenCalledTimes(1)
})
