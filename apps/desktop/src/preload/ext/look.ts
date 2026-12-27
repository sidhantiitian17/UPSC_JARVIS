import type { LookApi, LookPictures } from '@jarvis/shared/src/ipc-ext/look'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<LookApi> = ({ invoke }) => ({
  pictures: () => invoke('pictures') as Promise<LookPictures>
})

export default build
