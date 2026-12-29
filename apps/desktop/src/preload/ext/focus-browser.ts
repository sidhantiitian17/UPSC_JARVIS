import type { FocusBrowserApi } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<FocusBrowserApi> = ({ invoke, on }) => ({
  breakTime: (action) => invoke('break-time', action) as ReturnType<FocusBrowserApi['breakTime']>,
  onShorts: (listener) => on('shorts', listener),
  onBreakEnded: (listener) => on('break-ended', listener),
  onEscape: (listener) => on('escape', listener),
  onFullscreenToggle: (listener) => on('fullscreen-toggle', listener),
  open: (url, bounds, pauseAds) =>
    invoke('open', url, bounds, pauseAds) as ReturnType<FocusBrowserApi['open']>,
  resize: (bounds) => invoke('resize', bounds) as Promise<void>,
  close: () => invoke('close') as Promise<void>
})
export default build
