import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserScreen } from './browser-screen'
import { LocaleProvider } from '../i18n/locale-context'
import type { FocusDownload, FocusTab, FocusTabsState } from '@jarvis/shared'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

const rect = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom }) as DOMRect

const tab = (patch: Partial<FocusTab>): FocusTab => ({
  id: 'tab-1',
  title: 'upsc.gov.in',
  url: 'https://upsc.gov.in/',
  kind: 'web',
  loading: false,
  ...patch
})

function show(): {
  open: ReturnType<typeof vi.fn>
  newTab: ReturnType<typeof vi.fn>
  activateTab: ReturnType<typeof vi.fn>
  closeTab: ReturnType<typeof vi.fn>
  openDownload: ReturnType<typeof vi.fn>
} {
  let state: FocusTabsState = { tabs: [], activeId: null }
  const download: FocusDownload = {
    id: 'dl-1',
    name: 'GS-Paper-I.pdf',
    path: '/home/user/focus-downloads/GS-Paper-I.pdf',
    url: 'https://upsc.gov.in/GS-Paper-I.pdf',
    state: 'completed',
    received: 2048,
    total: 2048,
    startedAt: 1,
    isPdf: true
  }
  const open = vi.fn(async (url: string) => {
    const opened = tab({ url: url.endsWith('/') ? url : url + '/', title: new URL(url).hostname })
    state = { tabs: [opened], activeId: opened.id }
    return { kind: 'opened' as const, ...state }
  })
  const newTab = vi.fn(async () => {
    const blank = tab({ id: 'tab-2', title: 'New tab', url: '' })
    state = { tabs: [...state.tabs, blank], activeId: blank.id }
    return state
  })
  const activateTab = vi.fn(async (id: string) => {
    state = { ...state, activeId: id }
    return state
  })
  const closeTab = vi.fn(async (id: string) => {
    const tabs = state.tabs.filter((item) => item.id !== id)
    state = { tabs, activeId: tabs[0]?.id ?? null }
    return state
  })
  const openDownload = vi.fn(async () => {
    const pdf = tab({
      id: 'tab-3',
      title: download.name,
      url: download.url,
      kind: 'pdf'
    })
    state = { tabs: [...state.tabs, pdf], activeId: pdf.id }
    return { kind: 'opened' as const, ...state }
  })
  vi.stubGlobal('jarvis', {
    ext: {
      'focus-browser': {
        open,
        newTab,
        activateTab,
        closeTab,
        openDownload,
        resize: vi.fn().mockResolvedValue(undefined),
        close: async () => undefined,
        onShorts: () => () => undefined,
        onBreakEnded: () => () => undefined,
        onEscape: () => () => undefined,
        onFullscreenToggle: () => () => undefined,
        onNotice: () => () => undefined,
        onTabs: () => () => undefined,
        onDownloads: () => () => undefined,
        downloads: async () => [download],
        revealDownload: async () => true,
        clearDownloads: async () => [],
        breakTime: async () => ({ remaining: 0, cooldown: 0 })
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
  render(
    <LocaleProvider locale="en">
      <BrowserScreen />
    </LocaleProvider>
  )
  return { open, newTab, activateTab, closeTab, openDownload }
}

it('shows tabs, switches and closes them, and lists downloads with where they went', async () => {
  const { open, newTab, activateTab, closeTab, openDownload } = show()

  // The Downloads list shows the file and its saved location.
  expect(await screen.findByText('GS-Paper-I.pdf')).toBeVisible()
  expect(screen.getByText(/focus-downloads\/GS-Paper-I\.pdf/)).toBeVisible()

  // Bookmarks still open in one click.
  fireEvent.click(screen.getByRole('button', { name: 'UPSC' }))
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith('https://upsc.gov.in', expect.anything(), false)
  )
  const firstTab = await screen.findByRole('tab', { name: /upsc\.gov\.in/ })
  expect(firstTab).toHaveAttribute('aria-selected', 'true')

  fireEvent.click(screen.getByRole('button', { name: '+ New tab' }))
  await waitFor(() => expect(newTab).toHaveBeenCalled())
  expect(await screen.findByRole('tab', { name: 'New tab' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(screen.getByLabelText('Study URL')).toHaveValue('')

  fireEvent.click(screen.getByRole('tab', { name: /upsc\.gov\.in/ }))
  await waitFor(() => expect(activateTab).toHaveBeenCalledWith('tab-1', expect.anything()))
  expect(screen.getByLabelText('Study URL')).toHaveValue('https://upsc.gov.in/')

  fireEvent.click(screen.getByRole('button', { name: 'Close tab New tab' }))
  await waitFor(() => expect(closeTab).toHaveBeenCalledWith('tab-2', expect.anything()))
  await waitFor(() => expect(screen.queryByRole('tab', { name: 'New tab' })).toBeNull())

  // Opening the downloaded PDF puts it in its own viewer tab.
  fireEvent.click(within(screen.getByLabelText('Downloads')).getByRole('button', { name: 'Open' }))
  await waitFor(() => expect(openDownload).toHaveBeenCalledWith('dl-1', expect.anything()))
  expect(await screen.findByRole('tab', { name: /PDF · GS-Paper-I\.pdf/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
}, 15_000)
