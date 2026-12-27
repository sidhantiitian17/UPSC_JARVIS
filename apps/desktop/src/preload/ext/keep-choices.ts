import type { KeepChoicesApi } from '@jarvis/shared/src/ipc-ext/keep-choices'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<KeepChoicesApi> = ({ invoke }) => ({
  now: () => invoke('now') as Promise<void>
})

export default build
