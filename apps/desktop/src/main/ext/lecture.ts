import { clipboard } from 'electron'
import type { MainExtension } from '../extensions'
import { gates } from '../lecture-gate'
const start: MainExtension = ({ handle, api }) => {
  handle('copy', (_window, text) => {
    if (typeof text !== 'string' || text.length > 30000) throw Error('Invalid text')
    clipboard.writeText(text)
  })
  handle('capture', (window) => gates.get(window)?.capture() ?? '')
  handle('lecture', (window) => gates.get(window)?.snapshot() ?? null)
  handle('check', (window) => gates.get(window)?.check(api))
  handle('approve', (window) => gates.get(window)?.approve())
}
export default start
