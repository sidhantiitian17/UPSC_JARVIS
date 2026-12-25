import type {
  AppUpdateApi,
  UpdateCheck,
  UpdatePreparation
} from '@jarvis/shared/src/ipc-ext/app-update'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<AppUpdateApi> = ({ invoke }) => ({
  check: () => invoke('check') as Promise<UpdateCheck>,
  prepare: () => invoke('prepare') as Promise<UpdatePreparation>
})
export default build
