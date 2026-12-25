import type { DoubtMicApi } from '@jarvis/shared/src/ipc-ext/doubt-mic'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<DoubtMicApi> = ({ invoke }) => ({
  available: () => invoke('available') as Promise<boolean>,
  start: (turn) => invoke('start', turn) as ReturnType<DoubtMicApi['start']>,
  stop: (turn, pcm, language) =>
    invoke('stop', turn, pcm, language) as ReturnType<DoubtMicApi['stop']>,
  cancel: (turn) => invoke('cancel', turn) as Promise<void>
})
export default build
