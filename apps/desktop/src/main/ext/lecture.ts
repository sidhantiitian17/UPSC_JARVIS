import type { MainExtension } from '../extensions'
import { gates } from '../lecture-gate'
const start: MainExtension = ({ handle, api }) => {
  handle('lecture', (window) => gates.get(window)?.snapshot() ?? null)
  handle('check', (window) => gates.get(window)?.check(api))
}
export default start
