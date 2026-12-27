import type { WindowButtonsApi } from '@jarvis/shared/src/ipc-ext/window-buttons'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<WindowButtonsApi> = ({ invoke }) => ({
  press: (button) => invoke('press', button) as Promise<void>
})

export default build
