import type { DesktopPlayerApi, PlayerState, PlayerResult } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<DesktopPlayerApi> = ({ invoke, on }) => ({
  shorts: (enabled) => invoke('shorts', enabled) as Promise<boolean>,
  search: (source, query) => invoke('search', source, query) as Promise<PlayerResult[]>,
  open: (source, id, ownerClicked) =>
    invoke('open', source, id, ownerClicked === true) as Promise<PlayerState | null>,
  play: () => invoke('play') as Promise<PlayerState | null>,
  pause: () => invoke('pause') as Promise<PlayerState | null>,
  next: () => invoke('next') as Promise<PlayerState | null>,
  nowPlaying: () => invoke('now-playing') as Promise<PlayerState | null>,
  display: (source, bounds) => invoke('display', source, bounds) as Promise<void>,
  stop: () => invoke('stop') as Promise<void>,
  onEscape: (listener) => on('escape', listener),
  onFullscreenToggle: (listener) => on('fullscreen-toggle', listener)
})
export default build
