import type { MainExtension } from '../extensions'
import { studySwitch } from '../study-switch'

const start: MainExtension = ({ handle }) => {
  handle('status', () => studySwitch().status())
  handle('plan', (window) => studySwitch().plan(window))
  handle('export-full', (window, choices) => studySwitch().exportFull(window, choices))
  handle('use-restored', (window, which) => studySwitch().useRestored(window, which))
  handle('use', (window, id) => studySwitch().use(window, id))
}
export default start
