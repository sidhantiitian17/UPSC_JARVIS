import type { InterviewMicApi } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<InterviewMicApi> = ({ invoke }) => ({
  start: (turn) => invoke('start', turn) as ReturnType<InterviewMicApi['start']>,
  stop: (turn, pcm) => invoke('stop', turn, pcm) as ReturnType<InterviewMicApi['stop']>,
  cancel: (turn) => invoke('cancel', turn) as Promise<void>
})
export default build
