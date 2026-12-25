import type {
  FullCopyPlan,
  FullCopyResult,
  StudyProfileApi,
  StudyProfileStatus,
  SwitchResult
} from '@jarvis/shared/src/ipc-ext/study-profile'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<StudyProfileApi> = ({ invoke }) => ({
  status: () => invoke('status') as Promise<StudyProfileStatus>,
  plan: () => invoke('plan') as Promise<FullCopyPlan | null>,
  exportFull: (choices) => invoke('export-full', choices) as Promise<FullCopyResult>,
  useRestored: (which) => invoke('use-restored', which) as Promise<SwitchResult>,
  use: (id) => invoke('use', id) as Promise<SwitchResult>
})
export default build
