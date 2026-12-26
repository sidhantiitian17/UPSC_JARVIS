import type { InterviewLiveApi } from '@jarvis/shared/src/ipc-ext/interview-live'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<InterviewLiveApi> = ({ invoke, on }) => ({
  allowMic: () => invoke('allow-mic') as Promise<boolean>,
  release: () => invoke('release') as Promise<void>,
  onAway: (listener) => on('away', () => listener())
})
export default build
