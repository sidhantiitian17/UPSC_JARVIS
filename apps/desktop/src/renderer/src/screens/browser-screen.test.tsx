import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserScreen } from './browser-screen'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

const rect = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom }) as DOMRect

/** The native page is drawn over all HTML, so it must make way for the app's own overlays. */
async function openPage(): Promise<{
  resize: ReturnType<typeof vi.fn>
  cover: (at: (x: number, y: number) => Element | null) => void
}> {
  const resize = vi.fn().mockResolvedValue(undefined)
  const open = vi.fn().mockResolvedValue({ kind: 'opened' })
  const close = async (): Promise<void> => undefined
  const onShorts = (): (() => void) => () => undefined
  const onBreakEnded = (): (() => void) => () => undefined
  const breakTime = async (): Promise<{ remaining: number; cooldown: number }> => ({
    remaining: 0,
    cooldown: 0
  })
  vi.stubGlobal('jarvis', {
    ext: { 'focus-browser': { open, resize, close, onShorts, onBreakEnded, breakTime } }
  })
  vi.stubGlobal('innerWidth', 1000)
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(100, 200, 900, 700))
  let hit: (x: number, y: number) => Element | null = () => screen.getByTestId('page-pane')
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => hit(x, y)
  })
  render(<BrowserScreen />)
  fireEvent.change(screen.getByLabelText('Study URL'), { target: { value: 'https://upsc.gov.in' } })
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByText('Page opened')
  await waitFor(() =>
    expect(resize).toHaveBeenLastCalledWith({ x: 100, y: 200, width: 800, height: 500 })
  )
  return { resize, cover: (at) => (hit = at) }
}

it('hides the page while a gate or dialog covers it and shows it again after', async () => {
  const { resize, cover } = await openPage()
  const pane = screen.getByTestId('page-pane')
  cover(() => document.body)
  await waitFor(() => expect(resize).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 0, height: 0 }))
  cover(() => pane)
  await waitFor(() =>
    expect(resize).toHaveBeenLastCalledWith({ x: 100, y: 200, width: 800, height: 500 })
  )
})

it('stops above a timer or notice fixed to the bottom corner', async () => {
  const { resize, cover } = await openPage()
  const pane = screen.getByTestId('page-pane')
  const corner = document.createElement('div')
  corner.className = 'fixed'
  corner.getBoundingClientRect = () => rect(700, 600, 984, 784)
  cover((x, y) => (x > 700 && y > 600 ? corner : pane))
  await waitFor(() =>
    expect(resize).toHaveBeenLastCalledWith({ x: 100, y: 200, width: 800, height: 400 })
  )
})

it('keeps a page opened just after a break ends, and idles when the break-end event arrives', async () => {
  let remaining = 60_000
  let breakEnded: () => void = () => undefined
  const breakTime = vi.fn(async () => ({
    remaining,
    cooldown: remaining > 0 ? 0 : 1_500_000
  }))
  vi.stubGlobal('jarvis', {
    ext: {
      'focus-browser': {
        open: vi.fn().mockResolvedValue({ kind: 'opened' }),
        resize: vi.fn().mockResolvedValue(undefined),
        close: async () => undefined,
        onShorts: () => () => undefined,
        onBreakEnded: (listener: () => void) => {
          breakEnded = listener
          return () => undefined
        },
        breakTime
      }
    }
  })
  vi.stubGlobal('innerWidth', 1000)
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(100, 200, 900, 700))
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: () => screen.getByTestId('page-pane')
  })
  render(<BrowserScreen />)
  await waitFor(() => expect(breakTime).toHaveBeenCalled(), { timeout: 3000 })
  await screen.findByRole('button', { name: /End break/ }, { timeout: 3000 })
  // The break expires in the main process; the user reopens a study page
  // before the next one-second poll notices remaining reaching zero.
  remaining = 0
  fireEvent.change(screen.getByLabelText('Study URL'), { target: { value: 'https://upsc.gov.in' } })
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByText('Page opened')
  const polls = breakTime.mock.calls.length
  await waitFor(() => expect(breakTime.mock.calls.length).toBeGreaterThan(polls), {
    timeout: 3000
  })
  expect(screen.getByText('Page opened')).toBeVisible()
  breakEnded()
  await screen.findByText('Open a study page to begin. Site data stays in memory until you quit.')
}, 15_000)

it('reserves a JARVIS feed only on YouTube', () => {
  render(<BrowserScreen />)
  fireEvent.click(screen.getByRole('button', { name: 'YouTube' }))
  expect(screen.getByRole('region', { name: 'JARVIS feed' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'YouTube Music' }))
  expect(screen.queryByRole('region', { name: 'JARVIS feed' })).toBeNull()
})
