import type { AddedPictures, LookApi, LookPictures } from '@jarvis/shared/src/ipc-ext/look'
import type { PreloadExtension } from '../extensions'

const build: PreloadExtension<LookApi> = ({ invoke }) => ({
  pictures: () => invoke('pictures') as Promise<LookPictures>,
  add: () => invoke('add') as Promise<AddedPictures | null>
})

export default build
