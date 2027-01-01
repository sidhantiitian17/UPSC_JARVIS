import type { FocusBrowserApi, FocusDownload, FocusTabsState } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<FocusBrowserApi> = ({ invoke, on }) => ({
  breakTime: (action) => invoke('break-time', action) as ReturnType<FocusBrowserApi['breakTime']>,
  onShorts: (listener) => on('shorts', listener),
  onBreakEnded: (listener) => on('break-ended', listener),
  onEscape: (listener) => on('escape', listener),
  onFullscreenToggle: (listener) => on('fullscreen-toggle', listener),
  onNotice: (listener) => on('notice', (payload) => listener(payload as 'blocked' | 'shorts')),
  onTabs: (listener) => on('tabs', (payload) => listener(payload as FocusTabsState)),
  onDownloads: (listener) => on('downloads', (payload) => listener(payload as FocusDownload[])),
  open: (url, bounds, pauseAds, options) =>
    invoke('open', url, bounds, pauseAds, options) as ReturnType<FocusBrowserApi['open']>,
  newTab: (bounds) => invoke('new-tab', bounds) as ReturnType<FocusBrowserApi['newTab']>,
  activateTab: (id, bounds) =>
    invoke('activate-tab', id, bounds) as ReturnType<FocusBrowserApi['activateTab']>,
  closeTab: (id, bounds) =>
    invoke('close-tab', id, bounds) as ReturnType<FocusBrowserApi['closeTab']>,
  downloads: () => invoke('downloads') as ReturnType<FocusBrowserApi['downloads']>,
  openDownload: (id, bounds) =>
    invoke('open-download', id, bounds) as ReturnType<FocusBrowserApi['openDownload']>,
  revealDownload: (id) =>
    invoke('reveal-download', id) as ReturnType<FocusBrowserApi['revealDownload']>,
  clearDownloads: () => invoke('clear-downloads') as ReturnType<FocusBrowserApi['clearDownloads']>,
  resize: (bounds) => invoke('resize', bounds) as Promise<void>,
  close: () => invoke('close') as Promise<void>
})
export default build
