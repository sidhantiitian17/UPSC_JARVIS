import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserScreen } from './browser-screen'
import { LocaleProvider } from '../i18n/locale-context'

const flags = vi.hoisted(() => ({ gateLocked: false, timerExpired: false }))
vi.mock('../gate/gate-host', async (load) => {
  const actual = await load<typeof import('../gate/gate-host')>()
  return {
    ...actual,
    useGate: () => ({ ...actual.useGate(), annotationsLocked: flags.gateLocked })
  }
})
vi.mock('../timer/timer-context', async (load) => {
  const actual = await load<typeof import('../timer/timer-context')>()
  return {
    ...actual,
    useTimer: () => {
      const timer = actual.useTimer()
      return flags.timerExpired
        ? { ...timer, state: { status: 'expired', kind: 'break', totalMs: 1000, focusedMs: 0 } }
        : timer
    }
  }
})

afterEach(() => {
  flags.gateLocked = false
  flags.timerExpired = false
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

const rect = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom }) as DOMRect

/** The native page is drawn over all HTML, so it must make way for the app's own overlays. */
async function openPage(): Promise<{
  open: ReturnType<typeof vi.fn>
  resize: ReturnType<typeof vi.fn>
  /** Escape inside the page, and a Shorts link in it. */
  page: { escape: () => void; shorts: () => void; f11: () => void }
  refresh: (locale?: 'en' | 'hi') => void
  close: ReturnType<typeof vi.fn>
  unmount: () => void
  cover: (at: (x: number, y: number) => Element | null) => void
}> {
  const resize = vi.fn().mockResolvedValue(undefined)
  const open = vi.fn().mockResolvedValue({ kind: 'opened' })
  const close = vi.fn()
  const page = {
    escape: (): void => undefined,
    shorts: (): void => undefined,
    f11: (): void => undefined
  }
  const onShorts = (tell: () => void): (() => void) => {
    page.shorts = tell
    return () => undefined
  }
  const onEscape = (tell: () => void): (() => void) => {
    page.escape = tell
    return () => (page.escape = () => undefined)
  }
  const onFullscreenToggle = (tell: () => void): (() => void) => {
    page.f11 = tell
    return () => (page.f11 = () => undefined)
  }
  const breakTime = async (): Promise<{ remaining: number; cooldown: number }> => ({
    remaining: 0,
    cooldown: 0
  })
  vi.stubGlobal('jarvis', {
    ext: {
      'focus-browser': {
        open,
        resize,
        close: async (): Promise<void> => {
          close()
        },
        onShorts,
        onEscape,
        onFullscreenToggle,
        breakTime
      }
    }
  })
  vi.stubGlobal('innerWidth', 1000)
  vi.stubGlobal('innerHeight', 800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect(100, 200, 900, 700))
  let hit: (x: number, y: number) => Element | null = () => screen.getByTestId('page-pane')
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    value: (x: number, y: number) => hit(x, y)
  })
  const pageView = (locale: 'en' | 'hi'): React.JSX.Element => (
    <LocaleProvider locale={locale}>
      <BrowserScreen />
    </LocaleProvider>
  )
  const { unmount, rerender } = render(pageView('en'))
  fireEvent.change(screen.getByLabelText('Study URL'), { target: { value: 'https://upsc.gov.in' } })
  fireEvent.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByText('Page opened')
  await waitFor(() =>
    expect(resize).toHaveBeenLastCalledWith({ x: 100, y: 200, width: 800, height: 500 })
  )
  return {
    open,
    resize,
    page,
    close,
    unmount,
    refresh: (locale = 'en') => rerender(pageView(locale)),
    cover: (at) => (hit = at)
  }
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

it('reserves a JARVIS feed only on YouTube', () => {
  render(<BrowserScreen />)
  fireEvent.click(screen.getByRole('button', { name: 'YouTube' }))
  expect(screen.getByRole('region', { name: 'JARVIS feed' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'YouTube Music' }))
  expect(screen.queryByRole('region', { name: 'JARVIS feed' })).toBeNull()
})

const wayBack = (): HTMLElement | null =>
  screen.queryByRole('button', { name: 'Leave full screen (Esc)' })

it('fills the screen with the same page and comes back on Escape, also from inside the page', async () => {
  const { open, page } = await openPage()
  const pane = screen.getByTestId('page-pane')
  for (const escape of [() => fireEvent.keyDown(window, { key: 'Escape' }), () => page.escape()]) {
    const button = screen.getByRole('button', { name: 'Full screen' })
    fireEvent.click(button)
    expect(wayBack()).toHaveFocus()
    expect(screen.getByRole('region', { name: 'Full screen' })).toHaveTextContent('upsc.gov.in')
    expect(screen.getByTestId('page-pane')).toBe(pane)
    expect(pane).toHaveClass('fixed')
    act(escape)
    expect(wayBack()).toBeNull()
    expect(pane).not.toHaveClass('fixed')
    expect(button).toHaveFocus()
  }
  expect(open).toHaveBeenCalledTimes(1)
})

it('offers full screen only for an open page and leaves it when the page goes', async () => {
  const { page } = await openPage()
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  act(() => page.shorts())
  expect(wayBack()).toBeNull()
  expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull()
})

it('leaves the window’s full screen when the owner goes to another screen', async () => {
  const exit = vi.fn().mockResolvedValue(undefined)
  Object.assign(document, { exitFullscreen: exit })
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: document.body })
  const { unmount } = await openPage()
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  unmount()
  expect(exit).toHaveBeenCalled()
  Reflect.deleteProperty(document, 'fullscreenElement')
  Reflect.deleteProperty(document, 'exitFullscreen')
})

it('shows an open lecture in full screen', async () => {
  const item = { source: 'youtube', videoId: 'abcdefghijk', title: 'Polity lecture' }
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
  vi.stubGlobal('jarvis', {
    ext: {
      player: {
        display: async () => undefined,
        shorts: async () => false,
        nowPlaying: async () => null,
        search: async () => [item],
        open: async () => ({ ...item, playing: false, locked: false }),
        onEscape: () => () => undefined
      }
    }
  })
  render(<BrowserScreen />)
  fireEvent.click(screen.getByRole('button', { name: 'YouTube' }))
  expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull()
  fireEvent.change(screen.getByLabelText('Search player'), { target: { value: 'polity' } })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Polity lecture' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Full screen' }))
  expect(screen.getByTestId('player-pane')).toHaveClass('fixed')
  expect(wayBack()).toBeInTheDocument()
})

it('toggles only the open pane on app or guest F11 and ignores held-key repeats', async () => {
  const { open, page } = await openPage()
  const pane = screen.getByTestId('page-pane')
  fireEvent.keyDown(window, { key: 'F11' })
  expect(pane).toHaveClass('fixed')
  fireEvent.keyDown(window, { key: 'F11', repeat: true })
  expect(pane).toHaveClass('fixed')
  act(() => page.f11())
  expect(pane).not.toHaveClass('fixed')
  act(() => page.f11())
  expect(pane).toHaveClass('fixed')
  fireEvent.keyDown(window, { key: 'F11' })
  expect(pane).not.toHaveClass('fixed')
  expect(open).toHaveBeenCalledTimes(1)
})

it('exits and refuses fullscreen when a gate locks the background or a break expires', async () => {
  const { open, page, refresh } = await openPage()
  const pane = screen.getByTestId('page-pane')
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  flags.gateLocked = true
  refresh()
  expect(pane).not.toHaveClass('fixed')
  expect(wayBack()).toBeNull()
  fireEvent.keyDown(window, { key: 'F11' })
  act(() => page.f11())
  expect(pane).not.toHaveClass('fixed')
  flags.gateLocked = false
  refresh()
  fireEvent.keyDown(window, { key: 'F11' })
  expect(pane).toHaveClass('fixed')
  flags.timerExpired = true
  refresh()
  expect(pane).not.toHaveClass('fixed')
  expect(wayBack()).toBeNull()
  fireEvent.keyDown(window, { key: 'F11' })
  expect(pane).not.toHaveClass('fixed')
  expect(screen.getByTestId('page-pane')).toBe(pane)
  expect(open).toHaveBeenCalledTimes(1)
})

it('keeps the full pane and URL across EN–HI–EN without reopening or closing', async () => {
  const { open, close, refresh } = await openPage()
  const pane = screen.getByTestId('page-pane')
  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }))
  expect(pane).toHaveClass('fixed')
  const closes = close.mock.calls.length
  refresh('hi')
  expect(screen.getByRole('region', { name: 'पूर्ण स्क्रीन' })).toHaveTextContent(
    'https://upsc.gov.in'
  )
  expect(screen.getByRole('button', { name: 'पूर्ण स्क्रीन से बाहर (Esc)' })).toBeVisible()
  expect(screen.getByLabelText('अध्ययन URL')).toHaveValue('https://upsc.gov.in')
  expect(screen.getByTestId('page-pane')).toBe(pane)
  expect(pane).toHaveClass('fixed')
  refresh('en')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(wayBack()).toBeNull()
  expect(pane).not.toHaveClass('fixed')
  expect(open).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(closes)
})
