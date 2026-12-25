import type { InterviewCameraApi } from '@jarvis/shared'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<InterviewCameraApi> = ({ invoke }) => ({
  models: () => invoke('models') as ReturnType<InterviewCameraApi['models']>,
  start: (id, consent) => invoke('start', id, consent) as Promise<boolean>,
  cancel: (id) => invoke('cancel', id) as Promise<void>
})
export default build
