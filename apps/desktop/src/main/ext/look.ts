import { join } from 'path'
import { app } from 'electron'
import type { MainExtension } from '../extensions'
import { readLookPictures } from '../look-pictures'

const register: MainExtension = ({ handle }) => {
  handle('pictures', () => readLookPictures(join(app.getPath('userData'), 'look')))
}

export default register
