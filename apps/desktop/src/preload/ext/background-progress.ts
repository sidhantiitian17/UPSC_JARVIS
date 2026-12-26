import type {
  BackgroundProgressApi,
  ProgressHistoryMap
} from '@jarvis/shared/src/ipc-ext/background-progress'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<BackgroundProgressApi> = ({ invoke }) => ({
  loadHistory: () => invoke('load-history') as Promise<ProgressHistoryMap>,
  saveDuration: (kind, durationMs) =>
    invoke('save-duration', kind, durationMs) as Promise<ProgressHistoryMap>,
  watchClose: () => invoke('watch-close') as Promise<void>
})

export default build
